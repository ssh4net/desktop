# Handoff: Chromium-free GitHub Desktop (Tauri + Node sidecar)

## Goal and constraints

- Replace the ~1.6 GB Electron+Chromium app with a Tauri shell and a Node
  sidecar backend, in stages.
- Chosen path: finish extracting the backend into the sidecar, then swap the
  Electron window for Tauri, then port backend operations to Rust incrementally.
- Do not break the existing Electron app while migrating.
- Renderer IPC goes through an injectable transport seam, not direct
  `ipcRenderer`.
- Sidecar reuses the existing `app/src/lib/git` layer; it does not reimplement
  Git. Sidecar runs Git local-only (no keychain, no hook proxy); `createCommit`
  has `useHookProxy?: boolean` (default true keeps Electron behavior).
- Web build uses `target: 'web'` so any Node/Electron import fails the build.
- Local commits only, one focused commit per step, no coauthors, no push.

## Current work

### DONE — Step 2: Tauri shell scaffold (completed 2026-12-16)

Implemented in `fe6e3f2de3`:

- `src-tauri/`: Cargo manifest, `build.rs`, `tauri.conf.json` (Tauri 2,
  `withGlobalTauri`, `frontendDist: ../out/sidecar`), capability
  `capabilities/default.json`, `src/main.rs`, `src/lib.rs`, and
  `icons/icon.ico` copied from the product icon.
- `lib.rs` starts the sidecar in setup, exposes `sidecar_send` (writes one
  request line to stdin), and a reader thread emits each stdout line as the
  `sidecar-line` event. The window loads `tauri.html`; `--path <repo>` is
  serialized safely and injected as `window.desktopSidecarPath`. In development
  the sidecar is `node --import tsx app/src/sidecar/main.ts` from the project
  root; a packaged build must set `GITHUB_DESKTOP_SIDECAR` (bundling still
  open).
- `app/src/ui/sidecar/host/tauri-bridge.ts` (webpack entry `tauri-bridge`) adapts
  `window.__TAURI__` (`withGlobalTauri`) to `window.desktopSidecar`, buffering
  `sidecar-line` payloads until the renderer subscribes.
- `app/static/sidecar-tauri.html` → `out/sidecar/tauri.html` loads
  `tauri-bridge.js` before the renderer; production `index.html` stays clean.
- `readRepositoryPath(search, hostPath?)` falls back to the host path.
- npm scripts `tauri:dev` and `tauri:check`; docs updated in
  `docs/technical/removing-chromium.md`.

Verification done here:

- `tsc` (app + script) clean; ESLint/Prettier clean; `npm run compile:sidecar`
  emits `tauri-bridge.js` and `tauri.html`.
- 39 tests pass, including new `createTauriBridge` tests (request send,
  event forwarding, buffering before subscribe) and host-path fallback tests.
- `tauri.conf.json` validates against `tauri-utils` 2.11 `Config`.
- `cargo fmt --check` clean. `cargo check --target x86_64-pc-windows-gnu`
  succeeds against Tauri 2.13.1 (using a fake `windres` stub only so the
  Windows resource build script can run; no linking). Native Linux
  `cargo check` fails before compiling the crate because
  `webkit2gtk-4.1`/`javascriptcoregtk-4.1` are not installed.

Still unverified / open for this shell:

- Run the window on a machine with Rust + webkit2gtk-4.1 (`npm run tauri:dev --
  --path <repo>`) to confirm the sidecar event bridge and page load.
- Sidecar packaging: `GITHUB_DESKTOP_SIDECAR` accepts one executable with no
  arguments, so a packaged app needs a self-contained sidecar binary (Node SEA,
  externalBin, or similar).
- Per-platform icons (PNG/ICNS) and Tauri bundling config, plus deciding
  whether to use the Tauri CLI instead of raw `cargo run`.

## Branch state

Working branch: `tauri-migration` (local only, 15 commits ahead of
`origin/development`, base `55215bf2b2`). Nothing pushed.

Commits on this branch, oldest first:

1. `9395c4f637` refactor: route renderer IPC through a transport interface.
2. `c535db4751` feat: add IPC filesystem channels for a Node-free renderer
   (`app/src/lib/fs-ipc.ts`, `app/src/main-process/ipc-fs.ts`, contract test).
3. `03a4be213e` docs: document the Chromium-free renderer blocker.
4. `a0b1658114` feat: add a Node sidecar for local repository operations
   (open/status/stage/commit, line protocol, globals, local-only Git).
5. `cd9227ce56` fix: read the commit SHA for a repository's first commit.
6. `dc9afdb478` feat: add a client for the sidecar protocol.
7. `ea6d2701b6` docs: record the sidecar boundary and its findings.
8. `e042bf7cff` feat: add a sidecar-backed repository screen
   (`RepositorySession`, `SidecarApp`, bridge, `webpack.sidecar.ts`).
9. `ec1d860de4` docs: describe the sidecar-backed screen.
10. `5d9bb47931` feat: serve the sidecar screen in a browser for development.
11. `dbe40f8ca0` docs: explain how to open the sidecar screen.
12. `413f02a2df` feat: stage and discard individual lines in the sidecar.
13. `7d896534a8` docs: add a handoff for the Tauri migration.
14. `fe6e3f2de3` feat: add a Tauri shell for the sidecar-backed screen.
15. docs: document the Tauri shell (adds the Tauri shell section to
    `docs/technical/removing-chromium.md` and updates this handoff).

Two pre-existing dirty entries must stay unstaged: `app/static/common/gitignore`
and `gemoji` (submodule). A repo-local `core.autocrlf input` fixed a whole-tree
dirty state.

## What works now

### Sidecar backend

- `app/src/sidecar/protocol.ts`: `SidecarRequest` union, typed method results,
  `IFileSelection` (`{ path, lines? }`), `IFileDiff` / `IDiffLine`. Line numbers
  are 1-based diff line numbers as returned by `repository.diff`.
- `app/src/sidecar/git-service.ts`: local-only Git operations —
  `repository.open`, `repository.status`, `repository.diff`,
  `repository.stage`, `repository.discard`, `repository.commit`. Partial
  staging/discard resolve line numbers into the existing `DiffSelection` and
  use `stageFiles` / `discardChangesFromSelection` with a certified diff basis.
  Whole-file discard restores from the index or removes untracked files. Commit
  reads the full SHA with `rev-parse HEAD`.
- `app/src/sidecar/server.ts`: request dispatcher; failures become error
  responses.
- `app/src/sidecar/client.ts`: `SidecarClient`, `SidecarError`,
  `ISidecarConnection`. `stdio-connection.ts`: `spawnSidecar`.
- `app/src/sidecar/main.ts` (imports `./globals` first, queues requests),
  `app/src/sidecar/globals.ts` (Webpack globals, placeholders, minimal
  `location`).

### Sidecar-backed screen

- `app/src/ui/sidecar/repository-session.ts`: screen state and commands behind
  `ISidecarRequester` — refresh, open file diff, toggle/select lines, stage
  selected, discard selected, stage/discard whole file, stage all, commit.
- `app/src/ui/sidecar/sidecar-app.tsx`: React view — file list with open/stage/
  discard, diff pane with per-line checkboxes and select all/none/stage
  selected/discard selected, commit form. Discards use `window.confirm`.
- `app/src/ui/sidecar/bridge.ts`: `window.desktopSidecar` adapter,
  `readRepositoryPath`. `index.tsx`: slice entry with `?path=`.
- `app/styles/ui/_sidecar.scss`: preview styles (used by `webpack.sidecar.ts`).

### Browser dev host

- `script/sidecar-host.ts`: serves built bundle, spawns sidecar, bridges via
  server-sent events (responses) and POST (requests). Dependency-free, same
  shape as planned Tauri commands.
- `script/sidecar-dev-server.ts`: CLI; `npm run start:sidecar -- <repo>`.
- `app/src/ui/sidecar/host/dev-bridge.ts` + `app/static/sidecar-dev.html`:
  browser bridge loaded before the renderer; output `dev.html` alongside the
  host-facing `index.html`.

Run it:

```
npm run compile:sidecar
npm run start:sidecar -- /path/to/repository
# open http://localhost:5180/ (redirects to dev.html?path=...)
```

## Verification (in this environment)

- `npx tsc --noEmit -p tsconfig.json` passes; `npx tsc -p script/tsconfig.json`
  passes.
- `npx eslint --rulesdir ./eslint-rules ...` and
  `npx prettier --check ...` clean.
- `npm run compile:sidecar` succeeds (`out/sidecar`, target `web`, no Node core
  requires).
- Tests (need `LOCAL_GIT_DIRECTORY=/tmp/dugite-system`):
  ```
  LOCAL_GIT_DIRECTORY=/tmp/dugite-system node script/test.mjs \
    app/test/unit/sidecar-test.ts \
    app/test/unit/sidecar-client-test.ts \
    app/test/unit/sidecar-partial-test.ts \
    app/test/unit/ui/sidecar \
    script/sidecar-host-test.ts
  ```
  Result: 39 pass, 0 fail. Covers sidecar service, partial stage/discard,
  client, session (unit + real process), bridge (browser + Tauri), IPC
  contract, host server, and a real sidecar through HTTP.
- Manual HTTP smoke test of the dev server round-tripped a real status request.
- Rust shell: `cargo fmt --check` clean, config validates against
  `tauri-utils` 2.11, and `cargo check --target x86_64-pc-windows-gnu` passes
  against Tauri 2.13.1 (with a fake `windres` stub for the Windows resource
  script; no linking). Native Linux `cargo check` is blocked on missing
  `webkit2gtk-4.1`/`javascriptcoregtk-4.1`.

## Environment notes and blockers

- Node here is 20.20.2; repo requires >=22.12.0. The existing Git test suite
  fails on `fs.promises.glob` — environmental, unrelated to these changes.
- No `webkit2gtk-4.1`/`4.0` and crates.io is unreachable, so the Rust/Tauri
  shell cannot be compiled here.
- No browser here, so the UI is verified by build, bridge tests, and HTTP round
  trip, not visually clicked.
- Dugite's bundled Git was never downloaded (`npm ci --ignore-scripts`); use
  `LOCAL_GIT_DIRECTORY=/tmp/dugite-system` (stub tree pointing at system git:
  `/usr/lib/git-core`, `/tmp/dugite-system/etc/gitconfig`).
- `desktop-notifications` was built manually so `tsc` can resolve it.
- Static import chain from the Git layer reaches UI (`lib/git/core.ts` →
  `managed-commit-identity` → `models/account` → `lib/api` → `lib/http` →
  `ui/lib/app-proxy` → `ui/main-process-proxy`, reads `__DARWIN__` at module
  scope); `models/formatting-preferences.ts` reads `location.href` on load.

## Next steps

1. **Run the Tauri shell for real** on a machine with Rust and webkit2gtk-4.1:
   `npm run tauri:dev -- --path /path/to/repository`. Fix anything the first
   window load reveals (page asset serving, `window.__TAURI__` access in
   `tauri-bridge.js`, event delivery, sidecar lifecycle).
2. **Sidecar packaging**: decide how the Node sidecar ships with the app (Node
   SEA, Tauri `externalBin`, bundled runtime) and make the Rust `sidecar_command`
   resolve it in release builds instead of requiring
   `GITHUB_DESKTOP_SIDECAR`.
3. **Packaging and icons**: add PNG/ICNS/ICO icons to `src-tauri/icons`, set
   bundle targets and metadata, and choose the Tauri CLI or keep cargo scripts.
4. **More backend operations**: history/log, branches/checkout, diff of
   committed changes, remotes/fetch/pull/push (these need auth/credential
   strategy beyond local-only), merge/rebase, tags, stashes, submodules.
5. **More screens**: history list and commit details, branch menu, compare/diff
   view, preferences. Continue the `RepositorySession` + protocol pattern so
   the React UI stays backend-independent.
6. **Renderer port**: move existing screens off `AppStore`/Electron renderer
   imports one slice at a time, using the IPC transport seam from commit 1.
7. **Rust port (incremental)**: after the Tauri shell works, replace sidecar
   methods with Rust implementations behind the same protocol, keeping the
   sidecar as fallback until parity.
8. **Remove Electron** entry points once Tauri reaches feature parity.

## Reference docs in repo

- `docs/technical/removing-chromium.md`: design note, sidecar boundary,
  vertical slice, dev host instructions, chosen path.
