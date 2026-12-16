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

## Branch state

Working branch: `tauri-migration` (local only, 12 commits ahead of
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
12. `413f02a2df` feat: stage and discard individual lines in the sidecar
    (current HEAD).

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
  Result: 29 pass, 0 fail. Covers sidecar service, partial stage/discard,
  client, session (unit + real process), bridge, IPC contract, host server,
  and a real sidecar through HTTP.
- Manual HTTP smoke test of the dev server round-tripped a real status request.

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

1. **Tauri shell scaffold (step 2)**: two Rust commands implementing the same
   send/subscribe shape as `ISidecarBridge` (spawn sidecar, write request lines,
   emit response events), load `out/sidecar/index.html`, pass the repository
   path. Must be written blind here; compile on a machine with Rust + webkit2gtk.
   Keep the bridge contract identical to `app/src/ui/sidecar/bridge.ts`.
2. **More backend operations**: history/log, branches/checkout, diff of
   committed changes, remotes/fetch/pull/push (these need auth/credential
   strategy beyond local-only), merge/rebase, tags, stashes, submodules.
3. **More screens**: history list and commit details, branch menu, compare/diff
   view, preferences. Continue the `RepositorySession` + protocol pattern so
   the React UI stays backend-independent.
4. **Renderer port**: move existing screens off `AppStore`/Electron renderer
   imports one slice at a time, using the IPC transport seam from commit 1.
5. **Rust port (incremental)**: after the Tauri shell works, replace sidecar
   methods with Rust implementations behind the same protocol, keeping the
   sidecar as fallback until parity.
6. **Packaging**: compare bundle size / installer size vs Electron, then
   remove Electron entry points once Tauri reaches feature parity.

## Reference docs in repo

- `docs/technical/removing-chromium.md`: design note, sidecar boundary,
  vertical slice, dev host instructions, chosen path.
