import { EventEmitter } from 'events'
import { getHostInfo } from './tauri-core'

const info = getHostInfo()

const env: Record<string, string | undefined> = { ...info.env }
let currentDir = info.cwd

const emitter = new EventEmitter()

const processShim = Object.assign(emitter, {
  env,
  platform: info.platform,
  arch: info.arch,
  argv: [...info.argv],
  execPath: info.argv[0] ?? 'github-desktop',
  version: 'v22.0.0',
  versions: {
    node: '22.0.0',
    v8: '0.0.0',
    chrome: '0.0.0',
    electron: '0.0.0',
  },
  pid: 1,
  ppid: 0,
  title: 'GitHub Desktop Lite',
  browser: true,
  resourcesPath: '/__app__',
  cwd: () => currentDir,
  chdir: (dir: string) => {
    currentDir = dir
  },
  nextTick: (fn: (...args: any[]) => void, ...args: any[]) => {
    Promise.resolve().then(() => fn(...args))
  },
  hrtime: Object.assign(
    (prev?: [number, number]): [number, number] => {
      const ms = performance.now()
      let sec = Math.floor(ms / 1000)
      let ns = Math.floor((ms % 1000) * 1e6)
      if (prev) {
        sec -= prev[0]
        ns -= prev[1]
        if (ns < 0) {
          sec -= 1
          ns += 1e9
        }
      }
      return [sec, ns]
    },
    {
      bigint: () => BigInt(Math.floor(performance.now() * 1e6)),
    }
  ),
  umask: () => 0o022,
  exit: (_code?: number) => {},
  stdout: { write: (s: string) => console.log(s) },
  stderr: { write: (s: string) => console.error(s) },
  stdin: new EventEmitter(),
  getProcessMemoryInfo: async () => ({ private: 0, residentSet: 0, shared: 0 }),
  memoryUsage: () => ({
    rss: 0,
    heapTotal: 0,
    heapUsed: 0,
    external: 0,
    arrayBuffers: 0,
  }),
})

// eslint-disable-next-line no-restricted-syntax
export default processShim
export { env }
export const platform = processShim.platform
export const arch = processShim.arch
export const argv = processShim.argv
export const execPath = processShim.execPath
export const version = processShim.version
export const versions = processShim.versions
export const pid = processShim.pid
export const cwd = processShim.cwd
export const nextTick = processShim.nextTick
export const hrtime = processShim.hrtime
export const stdout = processShim.stdout
export const stderr = processShim.stderr
