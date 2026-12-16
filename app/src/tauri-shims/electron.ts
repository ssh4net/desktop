import { EventEmitter } from 'events'
import { getHostInfo, tauriInvoke } from './tauri-core'
import * as fsPromises from './fs-promises'

const ipcEmitter = new EventEmitter()

async function handleInvoke(channel: string, args: any[]): Promise<any> {
  switch (channel) {
    case 'fs-read-file':
      return fsPromises.readFile(args[0], args[1])
    case 'fs-write-file':
      return fsPromises.writeFile(args[0], args[1], args[2])
    case 'fs-readdir':
      return fsPromises.readdir(args[0])
    case 'fs-mkdir':
      return fsPromises.mkdir(args[0], args[1])
    case 'fs-unlink':
      return fsPromises.unlink(args[0])
    case 'fs-readlink':
      return fsPromises.readlink(args[0])
    case 'fs-symlink':
      return fsPromises.symlink(args[0], args[1])
    case 'fs-stat': {
      const st = await fsPromises.stat(args[0])
      return {
        size: st.size,
        mtime: st.mtime.toISOString(),
        isDirectory: st.isDirectory(),
      }
    }
    case 'fs-rm':
      return fsPromises.rm(args[0])

    case 'get-path':
      return tauriInvoke<string>('host_get_path', { kind: args[0] })
    case 'get-app-path':
      return '/__app__'
    case 'get-exec-path':
      return getHostInfo().argv[0] ?? 'github-desktop'
    case 'get-app-architecture':
      return getHostInfo().arch
    case 'is-running-under-arm64-translation':
      return false
    case 'move-to-trash':
      return tauriInvoke<void>('host_move_to_trash', { path: args[0] })
    case 'show-item-in-folder':
      return tauriInvoke<void>('host_show_item_in_folder', { path: args[0] })
    case 'write-clipboard-text':
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(args[0])
          return
        } catch {
          // Fall back to Rust clipboard helper.
        }
      }
      return tauriInvoke<void>('host_clipboard_write', { text: args[0] })
    case 'confirm-reveal-directory':
      return true
    case 'show-contextual-menu':
      // Native context menu wiring is Stage 4; return null (no selection).
      return null
    case 'is-window-focused':
      return tauriInvoke<boolean>('host_window_action', {
        action: 'is_focused',
      })
    case 'is-window-maximized':
      return tauriInvoke<boolean>('host_window_action', {
        action: 'is_maximized',
      })
    case 'get-current-window-state':
      return tauriInvoke<string>('host_window_action', {
        action: 'get_state',
      })
    case 'get-current-window-zoom-factor':
      return 1
    case 'open-external':
      return tauriInvoke<boolean>('host_open_external', { url: args[0] })
    case 'is-in-application-folder':
      return true
    case 'move-to-applications-folder':
      return undefined
    case 'check-for-updates':
      return undefined
    case 'resolve-proxy':
      return 'DIRECT'
    case 'show-open-dialog': {
      const opts = args[0] ?? {}
      const props: string[] = opts.properties ?? []
      return tauriInvoke<string | null>('host_open_dialog', {
        req: {
          title: opts.title ?? null,
          defaultPath: opts.defaultPath ?? null,
          directory: props.includes('openDirectory'),
        },
      })
    }
    case 'show-save-dialog':
      return null
    case 'get-apple-action-on-double-click':
      return 'Maximize'
    case 'should-use-dark-colors':
      return (
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches)
      )
    case 'save-guid':
      return tauriInvoke<void>('host_guid_save', { guid: args[0] })
    case 'get-guid':
      return tauriInvoke<string>('host_guid_get')
    case 'show-notification':
      return null
    case 'get-notifications-permission':
      return 'default'
    case 'request-notifications-permission':
      return false
    default:
      console.warn(`[tauri-ipc] Unhandled invoke channel: ${channel}`)
      return undefined
  }
}

function handleSend(channel: string, args: any[]): void {
  switch (channel) {
    case 'log':
      tauriInvoke('host_log', {
        level: String(args[0] ?? 'info'),
        message: String(args[1] ?? ''),
      }).catch(() => {})
      break
    case 'minimize-window':
      tauriInvoke('host_window_action', { action: 'minimize' }).catch(() => {})
      break
    case 'maximize-window':
      tauriInvoke('host_window_action', { action: 'maximize' }).catch(() => {})
      break
    case 'unmaximize-window':
      tauriInvoke('host_window_action', { action: 'unmaximize' }).catch(
        () => {}
      )
      break
    case 'close-window':
    case 'quit-app':
      tauriInvoke('host_window_action', { action: 'close' }).catch(() => {})
      break
    case 'focus-window':
      tauriInvoke('host_window_action', { action: 'focus' }).catch(() => {})
      break
    case 'unsafe-open-directory':
      tauriInvoke('host_show_item_in_folder', { path: args[0] }).catch(() => {})
      break
    case 'get-app-menu':
      Promise.resolve().then(() => {
        ipcEmitter.emit('app-menu', {}, { items: [] })
      })
      break
    case 'renderer-ready': {
      const argv = getHostInfo().argv
      let repoPath: string | null = null
      for (let i = 1; i < argv.length; i++) {
        if (argv[i] === '--path' && argv[i + 1]) {
          repoPath = argv[i + 1]
          break
        }
        if (argv[i].startsWith('--path=')) {
          repoPath = argv[i].slice('--path='.length)
          break
        }
      }
      if (repoPath) {
        // Bypass first-run welcome when launched directly against a repository.
        try {
          localStorage.setItem('has-shown-welcome-flow', '1')
        } catch {}
        setTimeout(() => {
          ipcEmitter.emit(
            'cli-action',
            {},
            { kind: 'open-repository', path: repoPath }
          )
        }, 100)
      }
      break
    }
    case 'update-menu-state':
    case 'update-preferred-app-menu-item-labels':
    case 'update-accounts':
    case 'set-native-theme-source':
    case 'update-window-background-color':
    case 'set-window-zoom-factor':
    case 'dialog-did-open':
    case 'select-all-window-contents':
    case 'execute-menu-item-by-id':
    case 'uncaught-exception':
    case 'send-error-report':
    case 'resolved-image-token':
    case 'will-quit':
    case 'will-quit-even-if-updating':
    case 'cancel-quitting':
    case 'quit-and-install-updates':
      break
    default:
      break
  }
}

export const ipcRenderer = {
  invoke: (channel: string, ...args: any[]) => handleInvoke(channel, args),
  send: (channel: string, ...args: any[]) => handleSend(channel, args),
  sendSync: (channel: string, ...args: any[]) => {
    handleSend(channel, args)
    return undefined
  },
  on: (channel: string, listener: (...args: any[]) => void) => {
    ipcEmitter.on(channel, listener)
    return ipcRenderer
  },
  once: (channel: string, listener: (...args: any[]) => void) => {
    ipcEmitter.once(channel, listener)
    return ipcRenderer
  },
  removeListener: (channel: string, listener: (...args: any[]) => void) => {
    ipcEmitter.removeListener(channel, listener)
    return ipcRenderer
  },
  removeAllListeners: (channel?: string) => {
    ipcEmitter.removeAllListeners(channel)
    return ipcRenderer
  },
}

export const shell = {
  beep: () => {},
  openExternal: (url: string) =>
    tauriInvoke<boolean>('host_open_external', { url }),
  openPath: (path: string) => tauriInvoke<string>('host_open_path', { path }),
  showItemInFolder: (path: string) => {
    tauriInvoke('host_show_item_in_folder', { path }).catch(() => {})
  },
  trashItem: (path: string) =>
    tauriInvoke<void>('host_move_to_trash', { path }),
  readShortcutLink: () => ({ target: '' }),
}

export const webUtils = {
  getPathForFile: (file: File & { path?: string }) => file.path ?? '',
}

export const clipboard = {
  writeText: (text: string) => {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => {
        tauriInvoke('host_clipboard_write', { text }).catch(() => {})
      })
    } else {
      tauriInvoke('host_clipboard_write', { text }).catch(() => {})
    }
  },
  readText: () => '',
}

export const app = {
  getPath: (kind: string) =>
    kind === 'userData' ? getHostInfo().userDataDir : getHostInfo().homedir,
  getVersion: () => '0.1.0',
  getName: () => 'GitHub Desktop Lite',
}

export const Menu = {
  buildFromTemplate: () => ({}),
  setApplicationMenu: () => {},
  getApplicationMenu: () => null,
}

export const BrowserWindow = {
  getAllWindows: () => [],
  getFocusedWindow: () => null,
}

// eslint-disable-next-line no-restricted-syntax
export default {
  ipcRenderer,
  shell,
  webUtils,
  clipboard,
  app,
  Menu,
  BrowserWindow,
}
