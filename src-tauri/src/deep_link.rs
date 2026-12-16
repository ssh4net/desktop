use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::Command;
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

use crate::host_bridge::{resolve_portable_data_dir, user_data_dir};

/// Tauri event emitted when an OAuth / `openrepo` deep-link URL arrives.
pub const DEEP_LINK_EVENT: &str = "app-deep-link";

/// Protocol scheme used by GitHub Desktop's dev OAuth client (`devClientId`).
/// Distinct from official GitHub Desktop's `x-github-client` /
/// `x-github-desktop-auth`, so registering it never collides with an official
/// installation on the same machine.
pub const OAUTH_PROTOCOL_SCHEME: &str = "x-github-desktop-dev-auth";

fn ipc_port_file() -> PathBuf {
    user_data_dir().join(".ipc-port")
}

/// Extract a supported deep-link URL (`x-github-desktop-dev-auth://...` or
/// `x-github-client://...`) from process arguments.
pub fn deep_link_from_args() -> Option<String> {
    std::env::args().skip(1).find(|arg| {
        let lower = arg.to_ascii_lowercase();
        lower.starts_with("x-github-desktop-dev-auth://")
            || lower.starts_with("x-github-client://")
            || lower.starts_with("x-github-desktop-auth://")
    })
}

/// If another instance of GitHub Desktop Lite is already running and this
/// invocation received a deep-link URL (e.g. from the browser after GitHub
/// OAuth), forward the URL to the running instance and return `true` so this
/// helper process can exit immediately.
pub fn try_forward_deep_link_to_running_instance() -> bool {
    let Some(url) = deep_link_from_args() else {
        return false;
    };

    let Ok(contents) = fs::read_to_string(ipc_port_file()) else {
        return false;
    };
    let mut parts = contents.split_whitespace();
    let Some(port_str) = parts.next() else {
        return false;
    };
    let Some(token) = parts.next() else {
        return false;
    };
    let Ok(port) = port_str.parse::<u16>() else {
        return false;
    };

    let addr = format!("127.0.0.1:{port}");
    let Ok(mut stream) = TcpStream::connect(&addr) else {
        return false;
    };
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));

    if writeln!(stream, "{token} {url}").is_err() {
        return false;
    }
    let _ = stream.flush();

    let mut ack = String::new();
    let mut reader = BufReader::new(stream);
    let _ = reader.read_line(&mut ack);
    ack.trim() == "OK"
}

/// Start a local authenticated loopback listener so OAuth redirect launches can
/// hand their URL directly to the running window.
pub fn start_deep_link_listener(app: AppHandle) {
    let Ok(listener) = TcpListener::bind("127.0.0.1:0") else {
        return;
    };
    let Ok(addr) = listener.local_addr() else {
        return;
    };
    let token = Uuid::new_v4().to_string();
    let port_path = ipc_port_file();
    if fs::write(&port_path, format!("{} {token}\n", addr.port())).is_err() {
        return;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&port_path, fs::Permissions::from_mode(0o600));
    }

    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut reader = BufReader::new(stream);
            let mut line = String::new();
            if reader.read_line(&mut line).is_err() {
                continue;
            }
            let trimmed = line.trim();
            let Some((recv_token, url)) = trimmed.split_once(' ') else {
                continue;
            };
            if recv_token != token || url.is_empty() {
                continue;
            }

            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            let _ = app.emit(DEEP_LINK_EVENT, url.to_string());

            let mut stream = reader.into_inner();
            let _ = writeln!(stream, "OK");
            let _ = stream.flush();
        }
    });
}

pub fn cleanup_deep_link_listener() {
    let _ = fs::remove_file(ipc_port_file());
}

/// Register the `x-github-desktop-dev-auth://` custom URL protocol for the
/// current user so GitHub OAuth sign-in redirects back to this executable
/// without touching official GitHub Desktop's `x-github-client://` handler.
#[tauri::command]
pub fn host_register_oauth_protocol() -> Result<(), String> {
    let exe =
        std::env::current_exe().map_err(|e| format!("Unable to locate current executable: {e}"))?;
    let exe_str = exe.to_string_lossy().into_owned();
    let portable_arg = if resolve_portable_data_dir().is_some() {
        " --portable"
    } else {
        ""
    };

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let base_key = format!(r"HKCU\Software\Classes\{OAUTH_PROTOCOL_SCHEME}");
        let cmd_key = format!(r"{base_key}\shell\open\command");
        let cmd_value = format!("\"{exe_str}\"{portable_arg} \"%1\"");

        let commands: [Vec<String>; 3] = [
            vec![
                "add".into(),
                base_key.clone(),
                "/ve".into(),
                "/t".into(),
                "REG_SZ".into(),
                "/d".into(),
                "URL:GitHub Desktop Lite OAuth Protocol".into(),
                "/f".into(),
            ],
            vec![
                "add".into(),
                base_key,
                "/v".into(),
                "URL Protocol".into(),
                "/t".into(),
                "REG_SZ".into(),
                "/d".into(),
                String::new(),
                "/f".into(),
            ],
            vec![
                "add".into(),
                cmd_key,
                "/ve".into(),
                "/t".into(),
                "REG_SZ".into(),
                "/d".into(),
                cmd_value,
                "/f".into(),
            ],
        ];

        for args in commands {
            let status = Command::new("reg")
                .args(&args)
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map_err(|e| format!("Failed to run reg.exe: {e}"))?;
            if !status.success() {
                return Err("Failed to register OAuth protocol handler in HKCU".to_string());
            }
        }
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        let apps_dir = dirs::data_local_dir()
            .unwrap_or_else(user_data_dir)
            .join("applications");
        let _ = fs::create_dir_all(&apps_dir);
        let desktop_file = apps_dir.join("github-desktop-lite-oauth.desktop");
        let entry = format!(
            "[Desktop Entry]\n\
             Type=Application\n\
             Name=GitHub Desktop Lite\n\
             Exec=\"{exe_str}\"{portable_arg} %u\n\
             NoDisplay=true\n\
             MimeType=x-scheme-handler/{OAUTH_PROTOCOL_SCHEME};\n"
        );
        fs::write(&desktop_file, entry).map_err(|e| e.to_string())?;
        let _ = Command::new("xdg-mime")
            .args([
                "default",
                "github-desktop-lite-oauth.desktop",
                &format!("x-scheme-handler/{OAUTH_PROTOCOL_SCHEME}"),
            ])
            .status();
        return Ok(());
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = (exe_str, portable_arg);
        Ok(())
    }
}
