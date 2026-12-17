# Handoff: GitHub Desktop Lite (Chromium-free Tauri + Rust Syscall Bridge)

## Goal and constraints

- De-bloat GitHub Desktop: remove bundled Chromium (~284 MiB runtime) and
  bundled Git (`dugite`) in favor of Tauri's system WebView and the system
  `git` executable, without shipping a bundled Node runtime.
- Preserve the real GitHub Desktop business logic (`AppStore`, `Dispatcher`,
  Dexie IndexedDB stores, `lib/git/*` parsers/workflows, and React UI) rather
  than rewriting it from scratch.
- Do not break the existing Electron app while migrating.
- Local commits only, one focused commit per step, no co-authors, no push.

## Current work

### DONE — Architecture pivot & Stage 1–3: Tauri + Rust Syscall Bridge running the real GitHub Desktop UI (2026-12-16)

Why we pivoted away from the Node sidecar + custom UI rewrite:

- Auditing `app/src/ui`, `app/src/lib`, and `app/src/models` showed that ~95%
  of GitHub Desktop's business logic is already browser-native JS/TS (Dexie
  IndexedDB, `localStorage`, `fetch`, React UI, Git output parsers).
- Moving `AppStore` into a Node sidecar was blocked by browser APIs anyway,
  and shipping a Node sidecar would reintroduce a ~95 MB V8/Node runtime only
  to throw it away later.
- Actual Node/Electron runtime coupling across the entire renderer reduces to
  a narrow syscall surface: `dugite`'s `exec()` in `app/src/lib/git/core.ts`,
  22 async `fs/promises` ops (only 4 sync FS calls total, none blocking core
  flows), `child_process`, `electron` (3 runtime renderer files), `keytar`
  (1 file), and `os`/`crypto`/pure-JS stdlib shims.

What landed:

1. **Rust syscall core (`src-tauri/src/`)**:
   - `process_bridge.rs`: resolves system `git` (`GITHUB_DESKTOP_GIT` or
     `PATH`, no bundled `dugite`), exposes fast one-shot `proc_exec` and
     streaming `proc_spawn` / `proc_stdin` / `proc_kill` (emitting `proc-chunk`
     and `proc-exit` events), and cleans up active children on `RunEvent::Exit`.
   - `fs_bridge.rs`: implements all 22 async `fs/promises` operations plus
     `fs_read_slice` (for partial reads / `createReadStream`), returning
     structured POSIX errno codes (`ENOENT`, `EEXIST`, `EACCES`, etc.) and
     resolving the virtual `/__app__` asset root.
   - `host_bridge.rs`: startup OS/env bootstrap (`window.__TAURI_HOST_INFO__`),
     `host_get_path`, `host_open_external`, `host_open_path`,
     `host_show_item_in_folder`, `host_move_to_trash`, `host_clipboard_write`,
     `host_guid_get`/`save`, `host_window_action`, `host_which`,
     `host_open_dialog`, `host_keyring_get`/`set`/`delete`, and tracing
     commands (`trace_dom`, `trace_console`).
   - `lib.rs`: removed the Node sidecar process completely; injects
     `__TAURI_HOST_INFO__`, WebKitGTK `setImmediate` and `requestIdleCallback`
     polyfills, and optional DOM/console tracing.
2. **Web-target shims & build (`app/src/tauri-shims/`, `app/webpack.tauri.ts`)**:
   - Compiles the **real** `app/src/ui/index.tsx` and CodeMirror
     `app/src/highlighter/index.ts` Web Worker under `target: 'web'` into
     `out/tauri/`.
   - Aliases `dugite` (keeping dugite's pure-JS `GitError` / `parseError` and
     routing `exec`/`spawn` to Rust system `git`), `fs`/`fs/promises`,
     `child_process`, `electron` (`ipcRenderer`, `shell`, `webUtils`,
     `clipboard`), `keytar`, `which`, `os`, `path`, `url` (resolving
     `/__app__` assets against `window.location.href`), `crypto` (pure-JS
     SHA-1/SHA-256 + Web Crypto `randomBytes`/`randomUUID`), `stream`,
     `stream/promises`, `async_hooks`, `timers`, `net`, `util`, `querystring`,
     `assert`, `buffer`, `process`, and stubs for optional/platform-only
     modules (`@github/copilot-sdk`, `desktop-notifications`,
     `desktop-trampoline`, `registry-js`, `app-path`, `fs-admin`).
   - Trimmed `choosealicense.com` copy down to `_licenses/` only (~588 KB
     instead of 14 MB).
   - Added npm scripts `compile:tauri` and `compile:tauri:prod`; switched
     `tauri:dev`, `tauri:build`, and `src-tauri/tauri.conf.json` to
     `out/tauri`.

### Verified end-to-end on the release binary (2026-12-16)

Launched `./src-tauri/target/release/github-desktop --path /tmp/tauri-smoke`
against a real Git repository (branch `main`, 1 initial commit `b82dad5`,
modified `hello.ts`) under WSLg with `GITHUB_DESKTOP_TRACE_DOM=1`:

- **Real Welcome screen** renders cleanly on fresh start (`Welcome to GitHub
  Desktop ... Sign in to GitHub.com / Sign in to GitHub Enterprise / Skip this
  step`) with global `git config` succeeding.
- **Real repository open + Changes + Diff**: DOM trace showed
  `Current repository tauri-smoke`, `Current branch main`, `Changes 1`,
  `1 changed file hello.ts Modified included`, `Commit 1 file to main`,
  `Undo`, and the real diff (`@@ -1,2 +1,3 @@`, `- hello world`,
  `+ hello tauri`, `line two`, `+ line three`).
- **Real History tab**: clicking History rendered `Initial commit`,
  `Test User`, `b82dad5`, `+2 -0`, `1 changed file hello.ts`, and the commit
  diff (`@@ -0,0 +1,2 @@`, `+ hello world`, `+ line two`).

### Measured release size (Linux x86_64, self-contained, NO Node, NO bundled Git)

| Artifact | Size |
| --- | --- |
| `.deb` installer (`GitHub Desktop_0.1.0_amd64.deb`) | **5.06 MiB** |
| Installed payload (`dpkg-deb` `Installed-Size`) | **12.66 MiB** (`12960` KiB) |
| Standalone release binary (`github-desktop`) | **13 MB** |
| Embedded production web assets (`out/tauri`) | **6.1 MB** (`renderer.js` 4.13 MiB minified + 57 CodeMirror modes 380 KiB + static assets) |
| Electron runtime only (`node_modules/electron/dist`) | 284 MiB (full packaged app ~1.6 GB) |

Unlike the earlier Phase A shell measurement, this **5.06 MiB `.deb` / 12.66 MiB
installed payload is complete** — it runs the full GitHub Desktop UI &
business logic directly with no external Node sidecar and no bundled Git.

## How to build and run

### Linux / WSLg

```bash
# Development build
npm run compile:tauri
WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1 \
  cargo run --manifest-path src-tauri/Cargo.toml -- --path /path/to/repo

# Production release + .deb bundle
npm run tauri:build
```

### Windows (side-by-side / portable testing)

`GitHub Desktop Lite` uses its own binary name (`github-desktop-lite.exe`),
bundle identifier (`com.github.GitHubDesktopLite`), and data directory
(`%APPDATA%\GitHub Desktop Lite`), so it coexists safely alongside official
GitHub Desktop.

```powershell
# Build standalone portable .exe reusing prebuilt out\tauri:
cargo build --release --manifest-path src-tauri\Cargo.toml

# Run in fully portable mode (all app data + WebView2 profile in portable-data\):
.\src-tauri\target\release\github-desktop-lite.exe --portable --path C:\path\to\repo

# Or build Windows installers (.msi / NSIS .exe):
npx tauri build
```

Portable mode activates automatically whenever `--portable` is passed,
`GITHUB_DESKTOP_LITE_DATA_DIR` is set, or a `portable-data` folder exists next
to the executable.

Tracing flags (useful under WSLg where window capture is black):

- `GITHUB_DESKTOP_TRACE_DOM=1`: logs visible page text on change.
- `GITHUB_DESKTOP_TRACE_CONSOLE=1`: forwards renderer `console.error`/warnings
  and uncaught exceptions to stderr (enabled by default in debug builds).
- `GITHUB_DESKTOP_GIT=/path/to/git`: overrides system `git` lookup.

## Environment notes

- Two pre-existing dirty entries must stay unstaged: `app/static/common/gitignore`
  and `gemoji` (submodule).
- System Git (`/usr/bin/git`, 2.43.0) is used directly; `LOCAL_GIT_DIRECTORY`
  is no longer needed for Tauri.
- Under WSLg, run with `WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1`.

## Next steps (Stage 4 — Native Parity & Cleanup)

### DONE in Stage 4 (2026-12-16)
- **Windows compatibility, isolation & portable mode** (`ab01f33207`,
  `f0314aad46`): renamed to **GitHub Desktop Lite** (`github-desktop-lite.exe`,
  `com.github.GitHubDesktopLite`, `%APPDATA%\GitHub Desktop Lite`), added
  `--portable` / `portable-data` isolation including WebView2 `data_directory`,
  fixed Windows `C:\`/UNC/`\__app__` paths, verified **12 MB** standalone
  Windows `.exe`.
- **Full menus & Git push streaming** (`ab94e4016f`, `d4ceb98277`): restored
  GitHub Desktop's full Windows `<AppMenuBar />` + right-click context menus,
  rewrote `stream.ts` as ES5-callable constructors for `byline`/`split2`, and
  stripped Electron-only `credential.helper=desktop` / `desktop-git-hooks-`
  overrides so system Git Credential Manager pushes directly to GitHub.
- **Native dialogs, notifications, cross-platform menus, OAuth & OS keychain**
  (`c6a0ea24bd`): added `host_save_dialog`, `host_show_notification`, native
  Linux/macOS Tauri menu bar (`menu_bridge.rs`), single-instance OAuth
  deep-link forwarder + isolated `x-github-desktop-dev-auth://` registration
  (`deep_link.rs`), and native OS `keyring` integration namespaced under
  `GitHub Desktop Lite - ...` (while keeping `--portable` isolated to
  `portable-data/.credentials.json`).
- **Telemetry removed & legacy Node sidecar deleted**: stripped all
  `cafe.github.com` / `central.github.com` usage telemetry, removed the
  Usage section from Settings → Advanced and Welcome, and deleted the
  obsolete Node sidecar prototype (`app/src/sidecar/`, `app/src/ui/sidecar/`,
  `app/webpack.sidecar.ts`, `script/sidecar-*.ts`, `fs-ipc.ts`, `ipc-fs.ts`).

### Remaining
1. **SMB / network mount performance & refresh strategy** (discuss before
   enabling `fs.watch` / aggressive background git polling; also external
   editor & shell discovery).
2. **Missing-Git startup detection & opt-in Official Desktop migration**
   (check standard Windows Git install paths when `PATH` misses `git.exe`,
   and optional read-only import of repo list + preferences from official
   GitHub Desktop).
3. **Release size tuning & installers**: add `[profile.release]` `lto`/`strip`
   in `src-tauri/Cargo.toml` and test Windows `.msi`/NSIS and macOS `.dmg`.
4. **Remove Electron** entry points once Tauri reaches full daily-driver parity.

## Reference docs in repo

- `docs/technical/removing-chromium.md`: architectural decision and evolution.
