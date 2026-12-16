import type { ISidecarConnection } from '../../sidecar/client'

/**
 * Link to the sidecar provided by the host window.
 *
 * A Chromium-free shell exposes this as a global, implemented with its own IPC
 * (a Tauri command and event, for example). The renderer never spawns a process
 * or opens a socket itself.
 */
export interface ISidecarBridge {
  /** Send one request line. The host appends the newline. */
  readonly send: (line: string) => void
  /** Subscribe to response lines. */
  readonly subscribe: (listener: (line: string) => void) => void
}

declare global {
  // The globals are named Window by the DOM, not by us.
  // eslint-disable-next-line @typescript-eslint/naming-convention
  interface Window {
    /** The host installs this before the bundle runs. */
    desktopSidecar?: ISidecarBridge
    /**
     * Repository a native host was started with.
     *
     * A Tauri window cannot rely on `?path=` in its URL, so it injects the
     * repository here before the page loads.
     */
    desktopSidecarPath?: string
    /**
     * Why the native host could not start its sidecar, when that happened.
     *
     * Injected by the Tauri shell; absent when the backend is available.
     */
    desktopSidecarHostError?: string
  }
}

/** Adapt a host bridge to the connection interface the client expects. */
export function connectionFromBridge(
  bridge: ISidecarBridge
): ISidecarConnection {
  return {
    write: line => bridge.send(line),
    // The bridge only delivers responses, so there is nothing to unsubscribe
    // from; it lives as long as the window does.
    onLine: listener => {
      bridge.subscribe(listener)
      return () => {}
    },
  }
}

/**
 * Read the repository to open from a query string such as `?path=/src/repo`.
 *
 * A native host may instead pass the repository directly through
 * `hostPath`. The query string wins when both are present, so the dev host can
 * keep using it. Returns null when neither provides a path, so the entry point
 * can explain what to do instead of failing on an empty path.
 */
export function readRepositoryPath(
  search: string,
  hostPath?: string | null
): string | null {
  const path = new URLSearchParams(search).get('path')

  if (path !== null && path.length > 0) {
    return path
  }

  return hostPath !== undefined && hostPath !== null && hostPath.length > 0
    ? hostPath
    : null
}
