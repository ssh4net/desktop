import type { ISidecarBridge } from '../bridge'

/**
 * The slice of Tauri's global API this bridge uses.
 *
 * The window is configured with `withGlobalTauri`, so the API is available on
 * `window.__TAURI__` without importing a package into the web bundle.
 */
export interface ITauriGlobal {
  readonly core: {
    invoke(command: string, args?: Record<string, unknown>): Promise<unknown>
  }
  readonly event: {
    listen(
      event: string,
      handler: (event: { payload: string }) => void
    ): Promise<() => void>
  }
}

/** The Tauri event the Rust shell emits one sidecar response line on. */
export const sidecarLineEvent = 'sidecar-line'

/**
 * Adapt Tauri's global API to the sidecar bridge shape.
 *
 * Requests go out through the `sidecar_send` command and responses arrive as
 * `sidecar-line` events. The event listener is registered at page start, but a
 * subscriber may attach later than the first response; lines that arrive while
 * nobody is listening are buffered and handed over on subscribe.
 */
export function createTauriBridge(tauri: ITauriGlobal): ISidecarBridge {
  const listeners = new Set<(line: string) => void>()
  const pending: Array<string> = []

  const deliver = (line: string) => {
    if (listeners.size === 0) {
      pending.push(line)
      return
    }

    for (const listener of listeners) {
      listener(line)
    }
  }

  void tauri.event
    .listen(sidecarLineEvent, event => deliver(event.payload))
    .catch(error =>
      console.error('Failed to listen for sidecar responses', error)
    )

  return {
    send: line => {
      void tauri.core
        .invoke('sidecar_send', { line })
        .catch(error =>
          console.error('Failed to send a sidecar request', error)
        )
    },
    subscribe: listener => {
      listeners.add(listener)

      if (pending.length > 0) {
        const buffered = pending.splice(0, pending.length)
        for (const line of buffered) {
          listener(line)
        }
      }
    },
  }
}

declare global {
  // The global is named Window by the DOM, not by us.
  // eslint-disable-next-line @typescript-eslint/naming-convention
  interface Window {
    __TAURI__?: ITauriGlobal
  }
}

// `undefined` in the browser tests, which exercise `createTauriBridge` directly.
const tauri = typeof window === 'undefined' ? undefined : window.__TAURI__

if (tauri !== undefined) {
  window.desktopSidecar = createTauriBridge(tauri)
}
