# GitHub Desktop Lite

**GitHub Desktop Lite** is a lightweight, de-bloated fork of [GitHub Desktop](https://desktop.github.com/) powered by [Tauri 2](https://v2.tauri.app/) and Rust. It preserves GitHub Desktop's TypeScript/React business logic and UI while removing the bundled Chromium browser, Node.js runtime, bundled Git binary, and all telemetry.

<picture>
  <source
    srcset="https://user-images.githubusercontent.com/634063/202742848-63fa1488-6254-49b5-af7c-96a6b50ea8af.png"
    media="(prefers-color-scheme: dark)"
  />
  <img
    width="1072"
    src="https://user-images.githubusercontent.com/634063/202742985-bb3b3b94-8aca-404a-8d8a-fd6a6f030672.png"
    alt="A screenshot of the GitHub Desktop application showing changes being viewed and committed with two attributed co-authors"
  />
</picture>

## Main Differences from Official Upstream GitHub Desktop

- **No Electron / Chromium bloat:** Uses Tauri 2 with the operating system's native WebView (WebView2 on Windows, WebKitGTK on Linux, WKWebView on macOS) and a native Rust syscall bridge instead of bundling Chromium and Node.js. Release builds are ~12 MB standalone on Windows (~5 MiB `.deb` on Linux) compared to ~300+ MB upstream.
- **Uses your system `git`:** Does not bundle an extra copy of Git (`dugite` runtime binary). Executes your installed system `git` directly (configurable via `GITHUB_DESKTOP_GIT`) and works directly with your system credential helper (e.g., Git Credential Manager), SSH keys, and repository hooks.
- **Zero telemetry & tracking:** All usage telemetry, `cafe.github.com` metric submissions, startup/opt-in pings, non-fatal exception telemetry, installation GUID rollout checks, and telemetry UI options have been completely removed.
- **Safe side-by-side & portable operation:** Uses its own product identity (`GitHub Desktop Lite`), application data folder (`%APPDATA%\GitHub Desktop Lite` / `~/.local/share/com.github.GitHubDesktopLite`), isolated OS keyring namespace (`GitHub Desktop Lite - <service>`), and isolated OAuth callback protocol (`x-github-desktop-dev-auth://`) so it can coexist safely alongside an official GitHub Desktop installation. Also supports portable mode via `--portable`, an adjacent `portable-data/` folder, or `GITHUB_DESKTOP_LITE_DATA_DIR`.
- **Two-lane logarithmic background sync & SMB optimizations:** Tracks all added repositories across independent **Local** and **Network / SMB** worker lanes with per-command timeouts, error isolation, configurable logarithmic idle-decay intervals, explicit mount/disk path rules, optional `git ls-remote` pre-checks, and foreground `.git/index` stat-cache refresh so slow or temporarily offline SMB shares never block other repos.
- **Native cross-platform packaging:** First-class support for Windows, Linux, and macOS from a single codebase.

## Runtime Requirements

- **System Git:** `git` installed and available on `PATH` (or pointed to via `GITHUB_DESKTOP_GIT`).
- **OS WebView:**
  - **Windows:** Microsoft Edge WebView2 Runtime (pre-installed on Windows 10/11).
  - **Linux:** `webkit2gtk-4.1` and GTK 3.
  - **macOS:** Built-in system WKWebView.
- No Node.js or Electron runtime is required to run the built application.

## Building from Source

### 1. Build the Web Assets (once per frontend change)

Requires Node.js and npm for bundling the TypeScript/React renderer:

```shell
npm ci --ignore-scripts
npm run compile:tauri:prod
```

### 2. Build the Native Application (Rust / Tauri)

Requires the [Rust toolchain](https://rustup.rs/):

```shell
# Standalone binary (no installer required)
cargo build --release --manifest-path src-tauri/Cargo.toml

# Or build platform installers (.msi / .exe / .deb / .dmg)
npx tauri build
```

On Windows, the standalone release executable is written to:

```powershell
src-tauri\target\release\github-desktop-lite.exe
```

You can copy it anywhere (e.g., `C:\Program Files\GitHub Desktop Lite\` or a user folder) and run it directly. Pass `--portable` (or create a `portable-data` folder next to the executable) to keep all settings, IndexedDB state, WebView data, and credentials local to that folder.

## Upstream Documentation & Contributing

GitHub Desktop Lite builds on top of the upstream [`desktop/desktop`](https://github.com/desktop/desktop) codebase. See [HANDOFF.md](./HANDOFF.md) and [docs/technical/removing-chromium.md](./docs/technical/removing-chromium.md) for architecture details on the Tauri + Rust migration.

## License

**[MIT](LICENSE)**

The MIT license grant is not for GitHub's trademarks, which include the logo
designs. GitHub reserves all trademark and copyright rights in and to all
GitHub trademarks. GitHub's logos include, for instance, the stylized
Invertocat designs that include "logo" in the file title in the following
folder: [logos](app/static/logos).

GitHub® and its stylized versions and the Invertocat mark are GitHub's
Trademarks or registered Trademarks. When using GitHub's logos, please be sure to
follow the GitHub [logo guidelines](https://github.com/logos).
