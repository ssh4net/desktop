import type { IpcChannelListener, IIpcTransport } from './ipc-transport'
import type { RequestChannels, RequestResponseChannels } from './ipc-shared'
// eslint-disable-next-line no-restricted-imports
import { ipcRenderer } from 'electron'

function invoke<T extends keyof RequestResponseChannels>(
  channel: T,
  ...args: Parameters<RequestResponseChannels[T]>
): ReturnType<RequestResponseChannels[T]> {
  return ipcRenderer.invoke(channel, ...args) as ReturnType<
    RequestResponseChannels[T]
  >
}

function send<T extends keyof RequestChannels>(
  channel: T,
  ...args: Parameters<RequestChannels[T]>
): void {
  ipcRenderer.send(channel, ...args)
}

function sendSync<T extends keyof RequestChannels>(
  channel: T,
  ...args: Parameters<RequestChannels[T]>
): void {
  // eslint-disable-next-line no-sync
  ipcRenderer.sendSync(channel, ...args)
}

function on<T extends keyof RequestChannels>(
  channel: T,
  listener: IpcChannelListener<T>
): void {
  ipcRenderer.on(channel, listener as any)
}

function once<T extends keyof RequestChannels>(
  channel: T,
  listener: IpcChannelListener<T>
): void {
  ipcRenderer.once(channel, listener as any)
}

function removeListener<T extends keyof RequestChannels>(
  channel: T,
  listener: IpcChannelListener<T>
): void {
  ipcRenderer.removeListener(channel, listener as any)
}

/**
 * The default renderer IPC transport, backed by Electron's `ipcRenderer`.
 */
export const electronIpcTransport: IIpcTransport = {
  invoke,
  send,
  sendSync,
  on,
  once,
  removeListener,
}
