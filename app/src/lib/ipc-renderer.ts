import type { IpcChannelListener, IIpcTransport } from './ipc-transport'
import { electronIpcTransport } from './ipc-transport-electron'
import type { RequestChannels, RequestResponseChannels } from './ipc-shared'

let transport: IIpcTransport = electronIpcTransport

/**
 * Replace the transport used by the renderer.
 *
 * Electron remains the default. Hosts that do not run inside Chromium can
 * install their own transport (for example one backed by a Node sidecar)
 * before any IPC traffic is sent.
 */
export function setIpcTransport(nextTransport: IIpcTransport): void {
  transport = nextTransport
}

/**
 * Send a message to the main process via channel and expect a result
 * asynchronously. This is the equivalent of ipcRenderer.invoke except with
 * strong typing guarantees.
 */
export function invoke<T extends keyof RequestResponseChannels>(
  channel: T,
  ...args: Parameters<RequestResponseChannels[T]>
): ReturnType<RequestResponseChannels[T]> {
  return transport.invoke(channel, ...args)
}

/**
 * Send a message to the main process via channel asynchronously. This is the
 * equivalent of ipcRenderer.send except with strong typing guarantees.
 */
export function send<T extends keyof RequestChannels>(
  channel: T,
  ...args: Parameters<RequestChannels[T]>
): void {
  return transport.send(channel, ...args)
}

/**
 * Send a message to the main process via channel synchronously. This is the
 * equivalent of ipcRenderer.sendSync except with strong typing guarantees.
 */
export function sendSync<T extends keyof RequestChannels>(
  channel: T,
  ...args: Parameters<RequestChannels[T]>
): void {
  // eslint-disable-next-line no-sync
  return transport.sendSync(channel, ...args)
}

/**
 * Subscribes to the specified IPC channel and provides strong typing of
 * the channel name, and request parameters. This is the equivalent of
 * using ipcRenderer.on.
 */
export function on<T extends keyof RequestChannels>(
  channel: T,
  listener: IpcChannelListener<T>
) {
  transport.on(channel, listener)
}

/**
 * Subscribes to the specified IPC channel and provides strong typing of
 * the channel name, and request parameters. This is the equivalent of
 * using ipcRenderer.once
 */
export function once<T extends keyof RequestChannels>(
  channel: T,
  listener: IpcChannelListener<T>
) {
  transport.once(channel, listener)
}

/**
 * Unsubscribes from the specified IPC channel and provides strong typing of
 * the channel name, and request parameters. This is the equivalent of
 * using ipcRenderer.removeListener
 */
export function removeListener<T extends keyof RequestChannels>(
  channel: T,
  listener: IpcChannelListener<T>
) {
  transport.removeListener(channel, listener)
}
