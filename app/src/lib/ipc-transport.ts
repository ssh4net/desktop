import type { IpcRendererEvent } from 'electron'
import type { RequestChannels, RequestResponseChannels } from './ipc-shared'

/**
 * A listener for a one-way IPC channel.
 *
 * The event type is intentionally the Electron one even though the transport
 * may not be Electron. It is a type-only import, erased at build time, and it
 * keeps existing listeners (which are typed against
 * `Electron.IpcRendererEvent`) compatible.
 */
export type IpcChannelListener<T extends keyof RequestChannels> = (
  event: IpcRendererEvent,
  ...args: Parameters<RequestChannels[T]>
) => void

/**
 * Abstraction over the renderer-to-main IPC mechanism.
 *
 * The renderer has historically talked to the main process through
 * Electron's `ipcRenderer`, and that coupling is the main obstacle to hosting
 * the renderer outside Chromium. Implementations of this interface let the
 * same call sites keep working on top of a different transport (for example a
 * Node sidecar) while the Electron implementation remains the default.
 */
export interface IIpcTransport {
  /**
   * Send a message to the main process via channel and expect a result
   * asynchronously.
   */
  invoke<T extends keyof RequestResponseChannels>(
    channel: T,
    ...args: Parameters<RequestResponseChannels[T]>
  ): ReturnType<RequestResponseChannels[T]>

  /**
   * Send a message to the main process via channel asynchronously.
   */
  send<T extends keyof RequestChannels>(
    channel: T,
    ...args: Parameters<RequestChannels[T]>
  ): void

  /**
   * Send a message to the main process via channel synchronously.
   *
   * Transports that cannot block the renderer may choose to throw from this
   * method until the corresponding call sites are made asynchronous.
   */
  sendSync<T extends keyof RequestChannels>(
    channel: T,
    ...args: Parameters<RequestChannels[T]>
  ): void

  /**
   * Subscribe to the specified IPC channel.
   */
  on<T extends keyof RequestChannels>(
    channel: T,
    listener: IpcChannelListener<T>
  ): void

  /**
   * Subscribe to the specified IPC channel for a single message.
   */
  once<T extends keyof RequestChannels>(
    channel: T,
    listener: IpcChannelListener<T>
  ): void

  /**
   * Unsubscribe from the specified IPC channel.
   */
  removeListener<T extends keyof RequestChannels>(
    channel: T,
    listener: IpcChannelListener<T>
  ): void
}
