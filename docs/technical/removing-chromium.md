# Removing Chromium from GitHub Desktop

Status: assessment. No production behavior changes are proposed here.

## Current model

GitHub Desktop is an Electron app, but Electron is not only the window:
the renderer runs the application backend.

- `app/src/ui/index.tsx` constructs `AppStore` in the renderer.
- `AppStore` imports the Git layer directly (`app/src/lib/git/*`).
- `app/src/lib/git/core.ts` imports `dugite`, which spawns `git` and needs
  `child_process`.
- Renderer modules also call Node built-ins directly: 14 files under `ui` and
  `lib/stores` import `fs`/`fs/promises` (37 import `fs`, `fs/promises`,
  `path`, `os`, or `child_process`), including `fs.promises.open`,
  `createReadStream`, `stat`, `rm`, and callback-style `readFile`.
- This works because the window is created with Node integration. There is no
  boundary between UI and backend to move.

## Why a Tauri shell swap is not enough

A system WebView (WKWebView on macOS, WebView2 on Windows) provides DOM and
JavaScript, but no Node built-ins. Loading the current renderer bundle in it
fails on `electron`, `dugite`, `child_process`, `fs`, and `path` before the
first screen renders. Replacing the window while keeping the code is therefore
not possible.

There are only three ways forward.

## Option A: extract the backend into a Node sidecar

Move `AppStore` and `lib/git` into a Node process (the sidecar), expose their
operations over IPC/RPC, and make the renderer a client. Then replace the
Electron window with Tauri, keeping Node only as a sidecar.

Work:

1. Define the renderer-facing backend API (state snapshots, commands,
   subscriptions).
2. Move stores and Git operations into the sidecar without changing their
   behavior.
3. Replace synchronous `appStore.getState()` reads with a local state cache
   fed by subscriptions; audit every synchronous call site.
4. Replace direct `fs` and `dugite` use with sidecar implementations.
5. Add the Tauri window, menus, notifications, updater, and packaging.
6. Optionally replace the sidecar with Rust incrementally.

This is a multi-week to multi-month rewrite of the application's core. It is
the only path that both removes Chromium and preserves the current feature
set.

## Option B: full Rust port

Reimplement the backend in Rust (`git2`/`gix` or system Git) and port the UI
to a Rust toolkit or keep React on a system WebView. Largest effort, smallest
result, best long-term fit if the goal is a genuinely native client.

## Option C: keep Electron, reduce the install size

Not a Chromium removal, but it addresses the 1.6 GB complaint:

- use system Git instead of the bundled `dugite` distribution;
- remove stale `app-x.y.z` directories left by Squirrel/Sparkle updates;
- prune unused Chromium locales and development artifacts;
- ship architecture-specific builds instead of universal ones.

This is days of work, not months, and keeps the current architecture.

## Work already landed

- `refactor: route renderer IPC through a transport interface` — the renderer
  no longer hard-codes `ipcRenderer`; a non-Electron host can install its own
  transport.
- `feat: add IPC filesystem channels for a Node-free renderer` — the subset of
  `fs/promises` used by the UI can now cross IPC, with a renderer-side shim.
- `feat: add a Node sidecar for local repository operations` — a process that
  reuses the existing Git layer and serves open, status, stage, and commit over
  newline-delimited JSON.
- `fix: read the commit SHA for a repository's first commit` — the parser
  returned `(root-commit)` for a repository's first commit.
- `feat: add a client for the sidecar protocol` — typed request/response
  correlation and error propagation over a transport the host supplies.

These are necessary but not sufficient: the renderer still constructs
`AppStore` and calls the Git layer directly, so it cannot yet run without Node.

## Sidecar design

- `app/src/sidecar/main.ts` is the process entry point. It installs the globals
  Webpack normally injects before any module that reads them is loaded, and
  serves requests one at a time so Git operations cannot interleave.
- `app/src/sidecar/protocol.ts` defines the request union and the typed result
  map. `app/src/sidecar/client.ts` is the host-side client; it depends only on a
  connection interface, so a Tauri command can replace stdio.
- `app/src/sidecar/git-service.ts` reuses `lib/git` in the local-only
  environment. The sidecar has no credential store, hook proxy, or account
  state, so a request cannot trigger a keychain prompt and repository hooks run
  directly.

Two findings from building the first slice:

- A Git-layer import statically reaches UI modules (`lib/git/core.ts` →
  `managed-commit-identity` → `models/account` → `lib/api` → `lib/http` →
  `ui/lib/app-proxy`), which read injectable globals while loading. The sidecar
  installs those globals; the eventual Rust backend will not need this chain.
- One model reads `location.href` at module load to detect a locale, so the
  sidecar provides that single property. It is the remaining DOM assumption
  reachable from the backend slice.

Partial staging and discard are supported: the screen selects diff lines, and
the sidecar resolves them into the existing `DiffSelection` machinery against a
certified diff basis so line numbers cannot drift between requests.

## Vertical slice

`app/src/ui/sidecar/` is the first screen that does not read a global store:

- `repository-session.ts` holds the screen's state (status, busy, error, last
  commit) and reaches the backend only through a narrow requester interface.
- `sidecar-app.tsx` subscribes to that session; it has no Git or Node logic.
- `bridge.ts` adapts a host-provided `window.desktopSidecar` link and chooses
  the repository from `window.desktopSidecarPath` (native host) or `?path=`
  (browser dev host).

Build it with `npm run compile:sidecar`, which writes `out/sidecar` (about
2.2 MB including source maps; `sidecar.js` is ~1 MB including React). The
config uses `target: 'web'`, so importing `fs`, `path`, or `electron` fails the
build.

The host still has to provide the sidecar link. In a Tauri window that becomes
a pair of Tauri commands. For development, `script/sidecar-host.ts` serves the
bundle, spawns the sidecar, and bridges them over server-sent events (responses)
and POST (requests); `script/sidecar-dev-server.ts` runs it:

```
npm run compile:sidecar
npm run start:sidecar -- /path/to/repository
```

Then open `http://localhost:5180/`, which redirects to the dev page with that
repository selected. The dev page loads `dev-bridge.js` before the renderer so
the link exists when the bundle starts; the production `index.html` expects the
native host to install the same global itself.

## Tauri shell

`src-tauri/` is the first native shell for the sidecar-backed screen:

- `src-tauri/src/lib.rs` starts the sidecar, exposes a `sidecar_send` command
  that writes one request line to its stdin, and emits every stdout line as the
  `sidecar-line` event. The window loads `tauri.html` with the repository from
  `--path <repo>` injected as `window.desktopSidecarPath` (serialized safely,
  because a window URL cannot be relied on to carry a path).
- `app/src/ui/sidecar/host/tauri-bridge.ts` is built alongside the renderer as
  `tauri-bridge.js`. It adapts Tauri's global API (`withGlobalTauri`) to
  `window.desktopSidecar`, buffering response lines that arrive before the
  renderer subscribes. `tauri.html` loads it before the renderer bundle, just
  like the dev page loads `dev-bridge.js`.
- If the sidecar cannot start, the setup still opens the window and injects the
  reason as `window.desktopSidecarHostError`; the renderer shows it. Requests
  made after the sidecar stops return an error instead of waiting forever, and
  `RunEvent::Exit` kills the child explicitly (the child dies ~110 ms after the
  window closes in the measured runs).
- The sidecar is spawned from the TypeScript entry with Node and `tsx` in
  development. A packaged build must provide a sidecar executable through
  `GITHUB_DESKTOP_SIDECAR`; bundling the sidecar (Node SEA, external binary, or
  otherwise) is still open.

Run it on a machine with Rust and the WebKitGTK development packages:

```
npm run tauri:dev -- --path /path/to/repository
```

The Rust shell builds against Tauri 2.13 and was run under WSLg: the window
opens, the sidecar starts, and a `repository.status` request from the renderer
made the full round trip through `sidecar_send` and back as a `sidecar-line`
event. Set `GITHUB_DESKTOP_TRACE_SIDECAR=1` to log both directions to stderr,
and `GITHUB_DESKTOP_TRACE_DOM=1` to log the visible page text whenever it
changes — that is how the rendered screen is verified where screenshots are not
possible. Without dugite's bundled Git, set `LOCAL_GIT_DIRECTORY` to a system
Git tree so the sidecar can run `git`.

Icons and bundle metadata are in place: `tauri icon` generated the PNG/ICNS/ICO
set and Windows Store logos, and `tauri.conf.json` lists the five platform
icons plus category, publisher, and descriptions. `npm run tauri:build` (Tauri
CLI 2.13.1) produces a Linux deb:

| Artifact | Size |
| --- | --- |
| deb installer | 3.52 MiB |
| installed payload | 10.27 MiB |
| release binary | ~11 MB |
| Electron runtime only (`electron/dist`) | 284 MiB |

The payload does not include the Node sidecar: that is the remaining packaging
cost until the sidecar is bundled or replaced by Rust, and it makes the 10.27
MiB a lower bound.

## Decision (updated 2026-12-16): Tauri + Rust Syscall Bridge

Auditing the full renderer (`app/src/ui`, `app/src/lib`, `app/src/models`)
showed that nearly all of GitHub Desktop's business logic is already
browser-native (Dexie IndexedDB, `localStorage`, `fetch`, React UI, and Git
output parsers), while its actual OS/Node surface is narrow (`dugite`'s
`exec()` in `app/src/lib/git/core.ts`, 22 async `fs/promises` ops,
`child_process`, 3 runtime `electron` files, `keytar`, and `os`/`crypto`/stdlib
shims).

Instead of shipping a ~95 MB Node sidecar and rewriting the UI/stores around a
new RPC protocol, we pivoted to hosting the **real** GitHub Desktop renderer
(`app/src/ui/index.tsx` + CodeMirror highlighter) directly inside Tauri under
`target: 'web'` (`app/webpack.tauri.ts` + `app/src/tauri-shims/`), backed by
Rust syscall commands in `src-tauri/src/` (`fs_bridge.rs`, `process_bridge.rs`
using system `git`, and `host_bridge.rs`).

Measured self-contained Linux x86_64 release build (no Chromium, no Node
runtime, no bundled Git):

| Artifact | Size |
| --- | --- |
| `.deb` installer | **5.06 MiB** |
| Installed payload (`Installed-Size`) | **12.66 MiB** |
| Release binary (`github-desktop`) | **13 MB** |
| Embedded production web assets (`out/tauri`) | **6.1 MB** |
| Electron runtime only (`electron/dist`) | 284 MiB |
