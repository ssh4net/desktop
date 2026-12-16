use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use std::thread;

use tauri::{Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

/// Event the Rust shell emits one sidecar response line on.
///
/// Must match `sidecarLineEvent` in
/// `app/src/ui/sidecar/host/tauri-bridge.ts`.
const SIDECAR_LINE_EVENT: &str = "sidecar-line";

/// Environment variable that overrides how the sidecar is launched.
const SIDECAR_COMMAND_ENV: &str = "GITHUB_DESKTOP_SIDECAR";

/// Environment variable that logs the bridge traffic to stderr.
const SIDECAR_TRACE_ENV: &str = "GITHUB_DESKTOP_TRACE_SIDECAR";

/// Whether to log sidecar traffic, for debugging the shell's bridge.
fn tracing() -> bool {
    std::env::var_os(SIDECAR_TRACE_ENV).is_some()
}

/// The running sidecar and the pipe used to send it requests.
struct Sidecar {
    stdin: Mutex<ChildStdin>,
    child: Mutex<Child>,
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// Write one request line to the sidecar.
///
/// Responses come back asynchronously as `sidecar-line` events read from the
/// sidecar's stdout.
#[tauri::command]
fn sidecar_send(state: State<'_, Sidecar>, line: String) -> Result<(), String> {
    if tracing() {
        eprintln!("window -> sidecar: {line}");
    }

    let mut stdin = state
        .stdin
        .lock()
        .map_err(|_| "Sidecar stdin lock is poisoned".to_string())?;

    writeln!(stdin, "{line}").map_err(|error| format!("Failed to write to sidecar: {error}"))?;
    stdin
        .flush()
        .map_err(|error| format!("Failed to flush sidecar request: {error}"))
}

/// How the sidecar process is launched.
struct SidecarCommand {
    program: PathBuf,
    args: Vec<String>,
    current_dir: PathBuf,
}

/// Decide how to start the sidecar.
///
/// Development runs the TypeScript entry with Node and `tsx` from the project
/// root. A packaged build has no source tree to point at, so it must set
/// `GITHUB_DESKTOP_SIDECAR` to a sidecar executable until the sidecar is
/// bundled with the app.
fn sidecar_command() -> Result<SidecarCommand, String> {
    if let Ok(explicit) = std::env::var(SIDECAR_COMMAND_ENV) {
        if !explicit.is_empty() {
            return Ok(SidecarCommand {
                program: PathBuf::from(explicit),
                args: Vec::new(),
                current_dir: std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")),
            });
        }
    }

    if !cfg!(debug_assertions) {
        return Err(format!(
            "No sidecar configured for a packaged build; set {SIDECAR_COMMAND_ENV}"
        ));
    }

    let project_root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or_else(|| "Unable to locate the project root".to_string())?
        .to_path_buf();
    let entry = project_root
        .join("app")
        .join("src")
        .join("sidecar")
        .join("main.ts");

    Ok(SidecarCommand {
        program: PathBuf::from("node"),
        args: vec![
            "--import".to_string(),
            "tsx".to_string(),
            entry.to_string_lossy().into_owned(),
        ],
        current_dir: project_root,
    })
}

/// Start the sidecar and forward its stdout lines to the window as events.
fn start_sidecar(app: tauri::AppHandle) -> Result<Sidecar, String> {
    let command = sidecar_command()?;

    let mut child = Command::new(&command.program)
        .args(&command.args)
        .current_dir(&command.current_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|error| {
            format!(
                "Failed to start the sidecar ({}): {error}",
                command.program.display()
            )
        })?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Sidecar has no stdin".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Sidecar has no stdout".to_string())?;

    thread::spawn(move || {
        let reader = BufReader::new(stdout);

        for line in reader.lines() {
            match line {
                Ok(line) => {
                    if tracing() {
                        eprintln!("sidecar -> window: {line}");
                    }
                    let _ = app.emit(SIDECAR_LINE_EVENT, line);
                }
                Err(_) => break,
            }
        }
    });

    Ok(Sidecar {
        stdin: Mutex::new(stdin),
        child: Mutex::new(child),
    })
}

/// Read `--path <repo>` or `--path=<repo>` from the command line.
fn repository_path_from_args() -> Option<String> {
    let mut args = std::env::args().skip(1);

    while let Some(arg) = args.next() {
        if let Some(path) = arg.strip_prefix("--path=") {
            if !path.is_empty() {
                return Some(path.to_string());
            }
        } else if arg == "--path" {
            return args.next().filter(|path| !path.is_empty());
        }
    }

    None
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let sidecar = start_sidecar(app.handle().clone()).map_err(std::io::Error::other)?;
            app.manage(sidecar);

            let mut window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("tauri.html".into()))
                    .title("GitHub Desktop")
                    .inner_size(1000.0, 700.0);

            if let Some(path) = repository_path_from_args() {
                // Serialize as a JSON string so quotes and backslashes in the
                // path cannot break out of the script.
                let literal = serde_json::to_string(&path)?;
                let script = format!("window.desktopSidecarPath = {literal};");
                window = window.initialization_script(script);
            }

            window.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![sidecar_send])
        .run(tauri::generate_context!())
        .expect("error while running GitHub Desktop");
}
