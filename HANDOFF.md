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

### DONE — Step 3: full-UI port, part 1 (main window and history)

Completed: 2026-12-16.

Priority change: the transport seam and sidecar are ready, so the UI port moves
to the front. The untouched Electron renderer cannot simply run in Tauri —
GitHub Desktop runs Git inside the renderer, so the webview would have to reroute
the whole Git layer anyway. Continue the original plan (screens on the sidecar
protocol), but port the real main-window layout now instead of growing the
preview screen piecemeal.

What changed:

- `repository.history` in the sidecar (`app/src/sidecar/git-service.ts`,
  `server.ts`), reusing `lib/git/log.ts` and returning serializable commits
  (sha, short sha, summary, body without co-authors, author name, ISO date).
- `RepositorySession` now has a `view` (`changes`/`history`), a `history` list,
  a `selectedCommit`, and a `commit(summary, description)` that joins them with
  a blank line. `refresh()` reloads whichever tab is active, and a commit
  invalidates the cached history.
- `sidecar-app.tsx` is now the real main-window shape rather than the preview:
  title bar (app name, repository path, branch, Refresh), Changes/History tabs,
  and a two-pane body (sidebar: changed files plus summary/description/commit
  form; detail: line-selectable diff or the selected commit's details).
- `_sidecar.scss` reworked for the chrome, using the app's design tokens.
- Tests: history through the sidecar against a real repository (summary, body,
  author, date), and session tests for loading/selecting history, refreshing
  while on the History tab, and summary + description commit messages.
- Verified in the real window: DOM trace shows the title bar, both tabs, the
  clean-tree sidebar, the commit button, and the branch resolving to `main`
  once the sidecar answers. Debug build; `generate_context!` embeds the web
  assets, so a webpack rebuild alone is not enough — `cargo build` is required.

Checks: 41 sidecar/session/host tests pass, `tsc` clean, ESLint clean,
Prettier applied, `cargo build` succeeds.

Still missing versus the original (next parts of the UI port): grouped change
sections and per-file icons, the real diff rendering (syntax highlighting,
image/binary diffs, context menus, whitespace toggle), History detail with
changed-file list and compare, branch menu and repository list, commit options
(co-authors, signing, hooks), undo commit, stash/tags/submodules/LFS, and
remotes (fetch/pull/push/auth).

### DONE — Phase A: a runnable, measurable shell (completed 2026-12-16)

A1 — lifecycle and failures:

- The window opens even when the sidecar cannot start; the Rust setup records
  the reason, injects `window.desktopSidecarHostError`, and the renderer shows
  an error screen instead of an empty page. Requests after a crash return "The
  sidecar stopped unexpectedly".
- `RunEvent::Exit` now stops the sidecar explicitly (`SidecarHost::stop`), so
  closing the window no longer relies on stdin EOF. Measured: the child is gone
  ~110 ms after close, in both the debug and the release binary, and both exit.
- `GITHUB_DESKTOP_TRACE_DOM=1` logs the visible page text (through a `trace_dom`
  command) whenever it changes. That is how the UI was verified under WSLg,
  where every window captures as black: the trace showed
  `Refresh /tmp/sidecar-smoke main Changed files 0 … to main`.

A1 verification: forced a missing sidecar (`GITHUB_DESKTOP_SIDECAR=/nonexistent/…`)
twice and both runs rendered "The repository backend could not start" with the
spawn error; closing the window with `WM_DELETE_WINDOW` exited the app and the
PID-based check saw the sidecar die in 116 ms.

A2 — packaging surface:

- Generated the full icon set with `tauri icon` (32/64/128/128@2x, ICNS, ICO,
  Windows Store logos; the Android/iOS sets were removed) and listed the five
  platform icons in `tauri.conf.json`, together with bundle metadata (category,
  publisher, descriptions, copyright).
- Added `@tauri-apps/cli` 2.13.1 as a dev dependency and an `npm run tauri:build`
  script; `npm run tauri:dev` still uses `cargo run`.

A3 — measured size (Linux x86_64, release, Tauri 2.13.1):

| Artifact | Size |
| --- | --- |
| `.deb` installer | 3.6 MB (3.52 MiB) |
| Installed payload | 10.27 MiB |
| Release binary | 11 MB |
| Web assets (`out/sidecar`) | 2.2 MiB |
| Electron runtime only (`node_modules/electron/dist`) | 284 MiB |

This payload is the shell plus the web bundle; the Node sidecar is **not**
included yet, so it is a lower bound on what shipping needs until the sidecar
is packaged or replaced by Rust. Even the whole Electron runtime alone is ~28x
larger than this installed payload.

### DONE — Step 2: Tauri shell scaffold (completed 2026-12-16)

Implemented in `fe6e3f2de3`:

- `src-tauri/`: Cargo manifest, `build.rs`, `tauri.conf.json` (Tauri 2,
  `withGlobalTauri`, `frontendDist: ../out/sidecar`), capability
  `capabilities/default.json`, `src/main.rs`, `src/lib.rs`, and
  `icons/icon.ico` copied from the product icon (`icons/icon.png` added in
  `9f4d70e57b`, because the app context embeds that file).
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
- `cargo fmt --check` clean. After installing the WebKitGTK 4.1 development
  packages (Ubuntu 24.04: `libwebkit2gtk-4.1-dev`,
  `libjavascriptcoregtk-4.1-dev`, `libsoup-3.0-dev`, `libgtk-3-dev`,
  `libayatana-appindicator3-dev`, `librsvg2-dev`, etc.), native `cargo check`
  and `cargo build` pass against Tauri 2.13.1.

### Runtime verification of the window (2026-12-16)

`src-tauri/target/debug/github-desktop --path /tmp/sidecar-smoke` under WSLg:

- The 1000x700 window opens, the Node sidecar starts as a child, and the
  process stays up.
- Adding the trace switch (`GITHUB_DESKTOP_TRACE_SIDECAR=1`, commit
  `0c3ca27713`) proved the full path end to end. The renderer's first request
  and the sidecar's reply were both logged:
  ```
  window -> sidecar: {"id":1,"method":"repository.status","params":{"path":"/tmp/sidecar-smoke"}}
  sidecar -> window: {"id":1,"result":{"branch":"main","head":"7d2162ad…","files":[]}}
  ```
  So the bundle loads, `window.__TAURI__` is reachable from `tauri-bridge.js`,
  `sidecar_send` reaches the process, and `sidecar-line` events reach the
  renderer.
- `LOCAL_GIT_DIRECTORY=/tmp/dugite-system` is required here because dugite's
  bundled Git was never downloaded (`npm ci --ignore-scripts`); without it the
  sidecar answers with a Git ENOENT error (still a valid round trip).
- WSLg needs no X server, but the window produced Mesa EGL/DRI3 warnings; it ran
  with `WEBKIT_DISABLE_DMABUF_RENDERER=1 LIBGL_ALWAYS_SOFTWARE=1`.
- Pixel-level verification is still impossible here: `ffmpeg`/x11grab captures
  a black frame for every window under WSLg, including a plain `xmessage`
  window, so this is a capture limitation rather than an app failure. Use the
  trace switch, or check the UI on a normal desktop session.

Still open for this shell:

- Sidecar packaging: `GITHUB_DESKTOP_SIDECAR` accepts one executable with no
  arguments, so a packaged app needs a self-contained sidecar binary (Node SEA,
  externalBin, or similar). This is now the dominant shipping cost.
- Windows and macOS bundles are configured but untested; only the Linux deb was
  built here.
- Visually confirm the rendered screen on a machine with a capturable display
  (the DOM trace substitutes here).

## Branch state

Working branch: `tauri-migration` (local only, 21 commits ahead of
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
16. `9f4d70e57b` fix: provide the icon PNG Tauri embeds in the app context.
17. `0c3ca27713` feat: trace sidecar traffic from the shell.
18. docs: record the Tauri window verification and the trace switch.
19. fix: harden the shell lifecycle and surface sidecar failures (error screen,
    explicit stop on exit, DOM trace).
20. build: bundle the Tauri shell with generated icons and the Tauri CLI
    (`@tauri-apps/cli`, `tauri:build`).
21. docs: record the Phase A results and the first bundle size.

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
  `tauri-utils` 2.11, native `cargo check`/`cargo build` pass, and the window
  was run under WSLg; see "Runtime verification of the window" above.
- Phase A: the failure screen was verified twice; with a child PID check the
  sidecar dies ~110 ms after the window closes (debug and release). The DOM
  trace showed the loaded repository (`main`, clean, `/tmp/sidecar-smoke`).
- `npm run tauri:build` produced
  `src-tauri/target/release/bundle/deb/GitHub Desktop_0.1.0_amd64.deb` (3.52 MiB;
  10.27 MiB installed). The release binary was run with a sidecar wrapper through
  `GITHUB_DESKTOP_SIDECAR` and made the same round trip.

## Environment notes and blockers

- Node here is 20.20.2; repo requires >=22.12.0. The existing Git test suite
  fails on `fs.promises.glob` — environmental, unrelated to these changes.
- WebKitGTK 4.1 development packages are installed (Ubuntu 24.04) and crates.io
  is reachable, so native `cargo check`/`cargo build` work. WSLg runs the
  window without an X server.
- No browser here, and WSLg screenshots are black for every window (x11grab
  limitation), so UI checks use the sidecar trace switch and the DOM trace
  (`GITHUB_DESKTOP_TRACE_DOM=1`) rather than pixels.
- Dugite's bundled Git was never downloaded (`npm ci --ignore-scripts`); use
  `LOCAL_GIT_DIRECTORY=/tmp/dugite-system` (stub tree pointing at system git:
  `/usr/lib/git-core`, `/tmp/dugite-system/etc/gitconfig`).
- `desktop-notifications` was built manually so `tsc` can resolve it.
- Static import chain from the Git layer reaches UI (`lib/git/core.ts` →
  `managed-commit-identity` → `models/account` → `lib/api` → `lib/http` →
  `ui/lib/app-proxy` → `ui/main-process-proxy`, reads `__DARWIN__` at module
  scope); `models/formatting-preferences.ts` reads `location.href` on load.

## Next steps

1. **UI port, part 2 — real Changes view**: replace the plain changed-file list
   and diff with the actual `app/src/ui/changes` components (grouped sections,
   file icons, commit form with summary/description/avatar, diff rendering with
   syntax highlighting and image/binary support). This is the step that makes
   the Tauri window look like GitHub Desktop; feed the existing components from
   `RepositorySession` through a store adapter instead of reimplementing them.
2. **UI port, part 3 — History**: commit details with the changed-file list for
   the selected commit (`getCommitDiff` in the sidecar), compare, and the
   undo-commit affordance.
3. **Sidebar and app chrome**: repository list/add/clone, branch menu, stash
   button, undo/redo, toolbar and app menu wiring.
4. **Sidecar packaging**: decide how the Node sidecar ships with the app (Node
   SEA, Tauri `externalBin`, bundled runtime) and make the Rust `sidecar_command`
   resolve it in release builds instead of requiring
   `GITHUB_DESKTOP_SIDECAR`. Until then the 10.27 MiB payload is a lower bound.
5. **Cross-platform bundles**: build and run the Windows and macOS bundles;
   only the Linux deb was produced here. Add version/metadata decisions
   (`0.1.0`, `com.github.GitHubClient`).
6. **More backend operations**: branches/checkout, remotes/fetch/pull/push
   (these need auth/credential strategy beyond local-only), merge/rebase,
   tags, stashes, submodules.
7. **Remaining screens**: preferences, onboarding, notifications, updates.
8. **Rust port (incremental)**: replace sidecar methods with Rust
   implementations behind the same protocol, keeping the sidecar as fallback
   until parity.
9. **Remove Electron** entry points once Tauri reaches feature parity.

## Reference docs in repo

- `docs/technical/removing-chromium.md`: design note, sidecar boundary,
  vertical slice, dev host instructions, chosen path.
