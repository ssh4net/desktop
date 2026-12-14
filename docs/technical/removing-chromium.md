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

These are necessary but not sufficient: they remove two dependencies, not the
Git backend that sits in the renderer.

## Decision

Pick a path before more code lands:

- A: commit to backend extraction; start with the API boundary and one
  vertical slice (for example repository status and commit).
- B: commit to a Rust client; treat this repository as a reference.
- C: keep Electron and optimize packaging and Git distribution.
