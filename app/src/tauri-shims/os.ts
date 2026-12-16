import { getHostInfo } from './tauri-core'

export const EOL = getHostInfo().eol

export function homedir(): string {
  return getHostInfo().homedir
}

export function tmpdir(): string {
  return getHostInfo().tmpdir
}

export function platform(): string {
  return getHostInfo().platform
}

export function arch(): string {
  return getHostInfo().arch
}

export function release(): string {
  return getHostInfo().release
}

export function type(): string {
  switch (getHostInfo().platform) {
    case 'darwin':
      return 'Darwin'
    case 'win32':
      return 'Windows_NT'
    default:
      return 'Linux'
  }
}

export function hostname(): string {
  return 'localhost'
}

export function endianness(): 'LE' | 'BE' {
  return 'LE'
}

export function cpus() {
  const count =
    typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
  return Array.from({ length: count }, () => ({
    model: 'cpu',
    speed: 0,
    times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 },
  }))
}

export function userInfo() {
  const info = getHostInfo()
  return {
    username: info.env.USER ?? info.env.USERNAME ?? 'user',
    uid: 1000,
    gid: 1000,
    shell: info.env.SHELL ?? '/bin/sh',
    homedir: info.homedir,
  }
}

// eslint-disable-next-line no-restricted-syntax
export default {
  EOL,
  homedir,
  tmpdir,
  platform,
  arch,
  release,
  type,
  hostname,
  endianness,
  cpus,
  userInfo,
}
