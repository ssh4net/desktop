import type { ISidecarBridge } from '../bridge'

/**
 * Browser bridge for the sidecar preview.
 *
 * Only the dev host loads this: it turns server-sent events into response
 * lines and posts requests back. A native shell replaces it with its own
 * bridge of the same shape.
 */
const listeners = new Set<(line: string) => void>()
const events = new EventSource('/sidecar/events')

events.onmessage = event => {
  for (const listener of listeners) {
    listener(event.data)
  }
}

events.onerror = () => {
  console.error('Lost the sidecar event stream; reconnecting')
}

const bridge: ISidecarBridge = {
  send: line => {
    void fetch('/sidecar/send', { method: 'POST', body: line }).catch(error =>
      console.error('Failed to send a sidecar request', error)
    )
  },
  subscribe: listener => {
    listeners.add(listener)
  },
}

window.desktopSidecar = bridge
