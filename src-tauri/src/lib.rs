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

/// Environment variable that logs the rendered page text.
const DOM_TRACE_ENV: &str = "GITHUB_DESKTOP_TRACE_DOM";

/// Initialization script installed when `DOM_TRACE_ENV` is set.
///
/// It reports the visible text whenever it changes, including the final state
/// after the sidecar answers. That makes page content readable where the
/// display cannot be captured.
const DOM_TRACE_SCRIPT: &str = r#"
window.addEventListener('load', () => {
  let last = null;
  setInterval(() => {
    const hostError = window.desktopSidecarHostError;
    const prefix = hostError === undefined ? '' : `[hostError=${hostError}] `;
    const text = prefix + document.body.innerText.replace(/\s+/g, ' ').trim();
    if (text !== last) {
      last = text;
      window.__TAURI__.core.invoke('trace_dom', { text });
    }
  }, 1000);
});
"#;

/// Whether to log sidecar traffic, for debugging the shell's bridge.
fn tracing() -> bool {
    std::env::var_os(SIDECAR_TRACE_ENV).is_some()
}

/// Whether to mirror the rendered text into the window title.
///
/// Screenshots are not available on every display (WSLg, for one), so this
/// makes the page content readable through the window manager instead.
fn tracing_dom() -> bool {
    std::env::var_os(DOM_TRACE_ENV).is_some()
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

/// The sidecar as the window sees it: running, or failed with a reason.
struct SidecarHost {
    state: Mutex<SidecarHostState>,
}

enum SidecarHostState {
    Running(Sidecar),
    Failed(String),
}

impl SidecarHost {
    fn running(sidecar: Sidecar) -> Self {
        Self {
            state: Mutex::new(SidecarHostState::Running(sidecar)),
        }
    }

    fn failed(message: String) -> Self {
        Self {
            state: Mutex::new(SidecarHostState::Failed(message)),
        }
    }

    /// Stop using the sidecar and report `message` to later requests.
    fn fail(&self, message: impl Into<String>) {
        let mut state = match self.state.lock() {
            Ok(state) => state,
            Err(_) => return,
        };

        if matches!(*state, SidecarHostState::Running(_)) {
            *state = SidecarHostState::Failed(message.into());
        }
    }

    /// Stop the sidecar and mark the host as failed.
    ///
    /// Dropping the shell does not reliably run `Sidecar::drop` (the process can
    /// exit without unwinding), so the exit path calls this explicitly.
    fn stop(&self, message: &str) {
        let sidecar = match self.state.lock() {
            Ok(mut state) => {
                let stopped = SidecarHostState::Failed(message.to_string());
                match std::mem::replace(&mut *state, stopped) {
                    SidecarHostState::Running(sidecar) => Some(sidecar),
                    SidecarHostState::Failed(_) => None,
                }
            }
            Err(_) => None,
        };

        // Dropping the sidecar closes its stdin, kills the process, and reaps it.
        drop(sidecar);
    }
}

/// Write one request line to the sidecar.
///
/// Responses come back asynchronously as `sidecar-line` events read from the
/// sidecar's stdout. When the sidecar never started, or stopped, the reason is
/// returned so the renderer can show it instead of waiting for a response.
#[tauri::command]
fn sidecar_send(state: State<'_, SidecarHost>, line: String) -> Result<(), String> {
    if tracing() {
        eprintln!("window -> sidecar: {line}");
    }

    let mut host = state
        .state
        .lock()
        .map_err(|_| "Sidecar state lock is poisoned".to_string())?;

    let sidecar = match &mut *host {
        SidecarHostState::Running(sidecar) => sidecar,
        SidecarHostState::Failed(message) => return Err(message.clone()),
    };

    let mut stdin = sidecar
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

        // The sidecar is gone; later requests should fail with a reason
        // instead of writing into a closed pipe or waiting forever.
        if let Some(host) = app.try_state::<SidecarHost>() {
            host.fail("The sidecar stopped unexpectedly");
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

/// Log the rendered text, for displays that cannot be captured.
#[tauri::command]
fn trace_dom(text: String) {
    eprintln!("window dom: {text}");
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // A sidecar that cannot start must not stop the window: the error
            // is handed to the renderer so it can explain what went wrong.
            let started = start_sidecar(app.handle().clone());
            let startup_error = started.as_ref().err().cloned();

            let host = match started {
                Ok(sidecar) => SidecarHost::running(sidecar),
                Err(message) => {
                    eprintln!("Failed to start the sidecar: {message}");
                    SidecarHost::failed(message)
                }
            };
            app.manage(host);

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

            if let Some(error) = startup_error {
                let literal = serde_json::to_string(&error)?;
                let script = format!("window.desktopSidecarHostError = {literal};");
                window = window.initialization_script(script);
            }

            if tracing_dom() {
                window = window.initialization_script(DOM_TRACE_SCRIPT);
            }

            window.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![sidecar_send, trace_dom])
        .build(tauri::generate_context!())
        .expect("error while building GitHub Desktop")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if tracing() {
                    eprintln!("window closed: stopping the sidecar");
                }
                if let Some(host) = app_handle.try_state::<SidecarHost>() {
                    host.stop("The sidecar was stopped because the window closed");
                }
            }
        });
}
