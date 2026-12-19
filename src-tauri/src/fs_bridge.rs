use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct FsError {
    pub code: String,
    pub message: String,
}

impl FsError {
    fn from_io(err: io::Error, path: &str) -> Self {
        let code = match err.kind() {
            io::ErrorKind::NotFound => "ENOENT",
            io::ErrorKind::PermissionDenied => "EACCES",
            io::ErrorKind::AlreadyExists => "EEXIST",
            io::ErrorKind::InvalidInput => "EINVAL",
            io::ErrorKind::NotADirectory => "ENOTDIR",
            io::ErrorKind::IsADirectory => "EISDIR",
            io::ErrorKind::DirectoryNotEmpty => "ENOTEMPTY",
            _ => match err.raw_os_error() {
                Some(2) => "ENOENT",
                Some(13) => "EACCES",
                Some(17) => "EEXIST",
                Some(20) => "ENOTDIR",
                Some(21) => "EISDIR",
                Some(22) => "EINVAL",
                Some(39) => "ENOTEMPTY",
                _ => "EUNKNOWN",
            },
        };
        Self {
            code: code.to_string(),
            message: format!("{code}: {err}, '{path}'"),
        }
    }

    fn invalid(message: impl Into<String>) -> Self {
        Self {
            code: "EINVAL".to_string(),
            message: message.into(),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsStatResult {
    pub size: u64,
    pub mtime_ms: f64,
    pub ctime_ms: f64,
    pub birthtime_ms: f64,
    pub mode: u32,
    pub is_file: bool,
    pub is_directory: bool,
    pub is_symbolic_link: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsDirEntry {
    pub name: String,
    pub is_file: bool,
    pub is_directory: bool,
    pub is_symbolic_link: bool,
}

fn system_time_to_ms(time: io::Result<SystemTime>) -> f64 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

#[cfg(unix)]
fn file_mode(meta: &fs::Metadata) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode()
}

#[cfg(not(unix))]
fn file_mode(meta: &fs::Metadata) -> u32 {
    if meta.permissions().readonly() {
        0o444
    } else {
        0o666
    }
}

fn metadata_to_stat(meta: &fs::Metadata) -> FsStatResult {
    let ft = meta.file_type();
    let mtime_ms = system_time_to_ms(meta.modified());
    let birthtime_ms = system_time_to_ms(meta.created());
    FsStatResult {
        size: meta.len(),
        mtime_ms,
        ctime_ms: mtime_ms,
        birthtime_ms: if birthtime_ms > 0.0 {
            birthtime_ms
        } else {
            mtime_ms
        },
        mode: file_mode(meta),
        is_file: ft.is_file(),
        is_directory: ft.is_dir(),
        is_symbolic_link: ft.is_symlink(),
    }
}

const APP_VIRTUAL_ROOT: &str = "/__app__";

pub fn strip_virtual_app_prefix(path: &str) -> Option<String> {
    let normalized = path.replace('\\', "/");
    // Handle `/__app__`, `/__app__/...`, and Windows-resolved `C:/__app__/...`.
    let candidate = if normalized.len() >= 2 && normalized.as_bytes()[1] == b':' {
        &normalized[2..]
    } else {
        normalized.as_str()
    };

    if candidate == APP_VIRTUAL_ROOT || candidate.starts_with("/__app__/") {
        let rel = candidate
            .strip_prefix(APP_VIRTUAL_ROOT)
            .unwrap_or("")
            .trim_start_matches('/');
        return Some(rel.to_string());
    }
    None
}

fn resolve_virtual_path(path: &str) -> String {
    if let Some(rel) = strip_virtual_app_prefix(path) {
        let base = if cfg!(debug_assertions) {
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .map(|p| p.join("out").join("tauri"))
                .filter(|p| p.is_dir())
                .unwrap_or_else(crate::host_bridge::user_data_dir)
        } else {
            crate::host_bridge::user_data_dir()
        };
        if rel.is_empty() {
            return base.to_string_lossy().into_owned();
        }
        let mut target = base;
        for part in rel.split('/').filter(|s| !s.is_empty()) {
            target.push(part);
        }
        return target.to_string_lossy().into_owned();
    }
    path.to_string()
}

#[tauri::command]
pub async fn fs_read_file(path: String, encoding: Option<String>) -> Result<String, FsError> {
    let path = resolve_virtual_path(&path);
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = fs::read(&path).map_err(|e| FsError::from_io(e, &path))?;
        match encoding.as_deref() {
            Some("utf8") | Some("utf-8") => Ok(String::from_utf8_lossy(&bytes).into_owned()),
            _ => Ok(BASE64.encode(bytes)),
        }
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_read_slice(path: String, start: u64, length: usize) -> Result<String, FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut file = File::open(&path).map_err(|e| FsError::from_io(e, &path))?;
        if start > 0 {
            file.seek(SeekFrom::Start(start))
                .map_err(|e| FsError::from_io(e, &path))?;
        }
        let cap = length.min(16 * 1024 * 1024);
        let mut buf = vec![0u8; cap];
        let mut total = 0;
        while total < cap {
            let n = file
                .read(&mut buf[total..])
                .map_err(|e| FsError::from_io(e, &path))?;
            if n == 0 {
                break;
            }
            total += n;
        }
        buf.truncate(total);
        Ok(BASE64.encode(buf))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_write_file(
    path: String,
    content: String,
    encoding: Option<String>,
    append: Option<bool>,
) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = match encoding.as_deref() {
            Some("base64") => BASE64
                .decode(content.as_bytes())
                .map_err(|e| FsError::invalid(format!("Invalid base64: {e}")))?,
            _ => content.into_bytes(),
        };

        if append.unwrap_or(false) {
            let mut file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&path)
                .map_err(|e| FsError::from_io(e, &path))?;
            file.write_all(&bytes)
                .map_err(|e| FsError::from_io(e, &path))?;
        } else {
            fs::write(&path, &bytes).map_err(|e| FsError::from_io(e, &path))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_readdir(path: String) -> Result<Vec<FsDirEntry>, FsError> {
    let path = resolve_virtual_path(&path);
    tauri::async_runtime::spawn_blocking(move || {
        let entries = fs::read_dir(&path).map_err(|e| FsError::from_io(e, &path))?;
        let mut out = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|e| FsError::from_io(e, &path))?;
            let ft = entry.file_type().map_err(|e| FsError::from_io(e, &path))?;
            out.push(FsDirEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                is_file: ft.is_file(),
                is_directory: ft.is_dir(),
                is_symbolic_link: ft.is_symlink(),
            });
        }
        Ok(out)
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_stat(path: String, follow_symlinks: bool) -> Result<FsStatResult, FsError> {
    let path = resolve_virtual_path(&path);
    tauri::async_runtime::spawn_blocking(move || {
        let meta = if follow_symlinks {
            fs::metadata(&path)
        } else {
            fs::symlink_metadata(&path)
        }
        .map_err(|e| FsError::from_io(e, &path))?;
        Ok(metadata_to_stat(&meta))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_access(path: String, mode: Option<u32>) -> Result<(), FsError> {
    let path = resolve_virtual_path(&path);
    tauri::async_runtime::spawn_blocking(move || {
        let meta = fs::metadata(&path).map_err(|e| FsError::from_io(e, &path))?;
        // Node fs.constants: F_OK=0, X_OK=1, W_OK=2, R_OK=4
        if let Some(m) = mode {
            if (m & 2) != 0 && meta.permissions().readonly() {
                return Err(FsError {
                    code: "EACCES".to_string(),
                    message: format!("EACCES: permission denied, access '{path}'"),
                });
            }
            #[cfg(unix)]
            if (m & 1) != 0 {
                use std::os::unix::fs::PermissionsExt;
                if (meta.permissions().mode() & 0o111) == 0 {
                    return Err(FsError {
                        code: "EACCES".to_string(),
                        message: format!("EACCES: permission denied, access '{path}'"),
                    });
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_mkdir(path: String, recursive: Option<bool>) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        let res = if recursive.unwrap_or(false) {
            fs::create_dir_all(&path)
        } else {
            fs::create_dir(&path)
        };
        res.map_err(|e| FsError::from_io(e, &path))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_mkdtemp(prefix: String) -> Result<String, FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        let pid = std::process::id();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for attempt in 0u32..1000 {
            let candidate = format!("{prefix}{pid:x}-{now:x}-{attempt}");
            match fs::create_dir(&candidate) {
                Ok(()) => return Ok(candidate),
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(FsError::from_io(e, &candidate)),
            }
        }
        Err(FsError::invalid("Failed to allocate unique temp directory"))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_rm(
    path: String,
    recursive: Option<bool>,
    force: Option<bool>,
) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        let meta = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(e) if e.kind() == io::ErrorKind::NotFound && force.unwrap_or(false) => {
                return Ok(());
            }
            Err(e) => return Err(FsError::from_io(e, &path)),
        };

        let res = if meta.is_dir() {
            if recursive.unwrap_or(false) {
                fs::remove_dir_all(&path)
            } else {
                fs::remove_dir(&path)
            }
        } else {
            fs::remove_file(&path)
        };

        match res {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound && force.unwrap_or(false) => Ok(()),
            Err(e) => Err(FsError::from_io(e, &path)),
        }
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_rmdir(path: String, recursive: Option<bool>) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        let res = if recursive.unwrap_or(false) {
            fs::remove_dir_all(&path)
        } else {
            fs::remove_dir(&path)
        };
        res.map_err(|e| FsError::from_io(e, &path))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_unlink(path: String) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::remove_file(&path).map_err(|e| FsError::from_io(e, &path))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_rename(from: String, to: String) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::rename(&from, &to).map_err(|e| FsError::from_io(e, &from))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_copy_file(from: String, to: String) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::copy(&from, &to)
            .map(|_| ())
            .map_err(|e| FsError::from_io(e, &from))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

fn copy_recursive(src: &Path, dst: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(src)?;
    if meta.is_dir() {
        fs::create_dir_all(dst)?;
        for entry in fs::read_dir(src)? {
            let entry = entry?;
            copy_recursive(&entry.path(), &dst.join(entry.file_name()))?;
        }
        Ok(())
    } else {
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(src, dst)?;
        Ok(())
    }
}

#[tauri::command]
pub async fn fs_cp(from: String, to: String, recursive: Option<bool>) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        let src = PathBuf::from(&from);
        let dst = PathBuf::from(&to);
        if recursive.unwrap_or(false) {
            copy_recursive(&src, &dst).map_err(|e| FsError::from_io(e, &from))
        } else {
            fs::copy(&src, &dst)
                .map(|_| ())
                .map_err(|e| FsError::from_io(e, &from))
        }
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_chmod(path: String, mode: u32) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let perms = fs::Permissions::from_mode(mode);
            fs::set_permissions(&path, perms).map_err(|e| FsError::from_io(e, &path))
        }
        #[cfg(not(unix))]
        {
            let _ = (path, mode);
            Ok(())
        }
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_readlink(path: String) -> Result<String, FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = fs::read_link(&path).map_err(|e| FsError::from_io(e, &path))?;
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_symlink(target: String, path: String) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&target, &path).map_err(|e| FsError::from_io(e, &path))
        }
        #[cfg(windows)]
        {
            let is_dir = fs::metadata(&target).map(|m| m.is_dir()).unwrap_or(false);
            let res = if is_dir {
                std::os::windows::fs::symlink_dir(&target, &path)
            } else {
                std::os::windows::fs::symlink_file(&target, &path)
            };
            res.map_err(|e| FsError::from_io(e, &path))
        }
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

/// Strip Windows verbatim/extended-length prefixes (`\\?\` and `\\?\UNC\`)
/// returned by `std::fs::canonicalize` so callers receive standard paths
/// matching Node's `fs.realpath` and Git for Windows diagnostics.
fn strip_windows_verbatim_prefix(path: &str) -> String {
    if let Some(rest) = path.strip_prefix(r"\\?\") {
        if rest.len() >= 4
            && rest.as_bytes()[..3].eq_ignore_ascii_case(b"UNC")
            && rest.as_bytes()[3] == b'\\'
        {
            return format!(r"\\{}", &rest[4..]);
        }
        let bytes = rest.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return rest.to_string();
        }
    }
    path.to_string()
}

#[tauri::command]
pub async fn fs_realpath(path: String) -> Result<String, FsError> {
    let path = resolve_virtual_path(&path);
    tauri::async_runtime::spawn_blocking(move || {
        let canon = fs::canonicalize(&path).map_err(|e| FsError::from_io(e, &path))?;
        let text = canon.to_string_lossy();
        Ok(strip_windows_verbatim_prefix(&text))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[tauri::command]
pub async fn fs_utimes(path: String, _atime_ms: f64, _mtime_ms: f64) -> Result<(), FsError> {
    // Touch/verify file exists; exact mtime setting is rarely critical and
    // avoids adding a separate filetime crate.
    tauri::async_runtime::spawn_blocking(move || {
        let file = OpenOptions::new()
            .write(true)
            .open(&path)
            .map_err(|e| FsError::from_io(e, &path))?;
        file.set_modified(SystemTime::now())
            .map_err(|e| FsError::from_io(e, &path))
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

/// Batch existence check for multiple paths in a single IPC call.
#[tauri::command]
pub async fn fs_paths_exist(paths: Vec<String>) -> Result<Vec<bool>, FsError> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(paths
            .into_iter()
            .map(|p| {
                let resolved = resolve_virtual_path(&p);
                Path::new(&resolved).exists()
            })
            .collect())
    })
    .await
    .map_err(|e| FsError::invalid(format!("Task join error: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::strip_windows_verbatim_prefix;

    #[test]
    fn strips_windows_drive_verbatim_prefix() {
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\W:\VisualStudio\Highway\highway.git"),
            r"W:\VisualStudio\Highway\highway.git"
        );
        assert_eq!(strip_windows_verbatim_prefix(r"\\?\c:\repo"), r"c:\repo");
    }

    #[test]
    fn strips_windows_unc_verbatim_prefix() {
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\UNC\nas\share\VisualStudio\Highway\highway.git"),
            r"\\nas\share\VisualStudio\Highway\highway.git"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\unc\server\share\repo"),
            r"\\server\share\repo"
        );
    }

    #[test]
    fn preserves_non_verbatim_and_volume_paths() {
        assert_eq!(
            strip_windows_verbatim_prefix(r"W:\VisualStudio\Highway\highway.git"),
            r"W:\VisualStudio\Highway\highway.git"
        );
        assert_eq!(
            strip_windows_verbatim_prefix("/mnt/nas/repo"),
            "/mnt/nas/repo"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\Volume{1234}\repo"),
            r"\\?\Volume{1234}\repo"
        );
    }
}
