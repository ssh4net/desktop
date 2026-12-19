import { getHostInfo } from './tauri-core'

function normalizeArray(parts: string[], allowAboveRoot: boolean): string[] {
  const res: string[] = []
  for (const p of parts) {
    if (!p || p === '.') {
      continue
    }
    if (p === '..') {
      if (res.length > 0 && res[res.length - 1] !== '..') {
        res.pop()
      } else if (allowAboveRoot) {
        res.push('..')
      }
    } else {
      res.push(p)
    }
  }
  return res
}

function makePosix() {
  const sep = '/'
  const delimiter = ':'

  function isAbsolute(p: string): boolean {
    return p.startsWith('/')
  }

  function normalize(p: string): string {
    if (!p) {
      return '.'
    }
    const isAbs = isAbsolute(p)
    const trailingSlash = p.endsWith('/')
    const normalized = normalizeArray(p.split('/'), !isAbs).join('/')
    if (!normalized && !isAbs) {
      return '.'
    }
    let out = isAbs ? '/' + normalized : normalized
    if (trailingSlash && !out.endsWith('/')) {
      out += '/'
    }
    return out
  }

  function join(...paths: string[]): string {
    const filtered = paths.filter(p => p && p.length > 0)
    if (filtered.length === 0) {
      return '.'
    }
    return normalize(filtered.join('/'))
  }

  function resolve(...paths: string[]): string {
    let resolvedPath = ''
    let resolvedAbsolute = false
    for (let i = paths.length - 1; i >= -1 && !resolvedAbsolute; i--) {
      const p = i >= 0 ? paths[i] : getHostInfo().cwd
      if (!p) {
        continue
      }
      resolvedPath = p + '/' + resolvedPath
      resolvedAbsolute = p.startsWith('/')
    }
    const norm = normalizeArray(
      resolvedPath.split('/'),
      !resolvedAbsolute
    ).join('/')
    return (resolvedAbsolute ? '/' : '') + norm || '.'
  }

  function dirname(p: string): string {
    if (!p) {
      return '.'
    }
    let end = p.length - 1
    while (end > 0 && p[end] === '/') {
      end--
    }
    const idx = p.lastIndexOf('/', end)
    if (idx === -1) {
      return '.'
    }
    if (idx === 0) {
      return '/'
    }
    return p.slice(0, idx)
  }

  function basename(p: string, ext?: string): string {
    if (!p) {
      return ''
    }
    let end = p.length
    while (end > 0 && p[end - 1] === '/') {
      end--
    }
    const start = p.lastIndexOf('/', end - 1) + 1
    let base = p.slice(start, end)
    if (ext && base.endsWith(ext) && base.length > ext.length) {
      base = base.slice(0, base.length - ext.length)
    }
    return base
  }

  function extname(p: string): string {
    const base = basename(p)
    const idx = base.lastIndexOf('.')
    if (idx <= 0) {
      return ''
    }
    return base.slice(idx)
  }

  function relative(from: string, to: string): string {
    const fromParts = resolve(from).split('/').filter(Boolean)
    const toParts = resolve(to).split('/').filter(Boolean)
    let common = 0
    while (
      common < fromParts.length &&
      common < toParts.length &&
      fromParts[common] === toParts[common]
    ) {
      common++
    }
    const up = new Array(fromParts.length - common).fill('..')
    return [...up, ...toParts.slice(common)].join('/')
  }

  function parse(p: string) {
    const root = isAbsolute(p) ? '/' : ''
    const dir = dirname(p)
    const base = basename(p)
    const ext = extname(base)
    const name = ext ? base.slice(0, -ext.length) : base
    return { root, dir, base, ext, name }
  }

  function format(obj: {
    dir?: string
    root?: string
    base?: string
    name?: string
    ext?: string
  }): string {
    const dir = obj.dir || obj.root || ''
    const base = obj.base || (obj.name || '') + (obj.ext || '')
    if (!dir) {
      return base
    }
    return dir === obj.root ? dir + base : dir + '/' + base
  }

  return {
    sep,
    delimiter,
    isAbsolute,
    normalize,
    join,
    resolve,
    dirname,
    basename,
    extname,
    relative,
    parse,
    format,
  }
}

function makeWin32() {
  const posixRef = makePosix()
  const sep = '\\'
  const delimiter = ';'

  const toSlash = (p: string) => p.replace(/\\/g, '/')
  const toBackslash = (p: string) => p.replace(/\//g, '\\')

  function isAbsolute(p: string): boolean {
    return (
      /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\') || p.startsWith('/')
    )
  }

  function normalize(p: string): string {
    const s = toSlash(p)
    const uncMatch = /^(\/\/[^/]+\/[^/]+)(\/.*)?$/.exec(s)
    if (uncMatch) {
      const root = uncMatch[1]
      const rest = uncMatch[2] || '/'
      return toBackslash(root + posixRef.normalize(rest))
    }
    const driveMatch = /^([a-zA-Z]:)(.*)$/.exec(p)
    if (driveMatch) {
      return (
        driveMatch[1] + toBackslash(posixRef.normalize(toSlash(driveMatch[2])))
      )
    }
    return toBackslash(posixRef.normalize(s))
  }

  function join(...paths: string[]): string {
    const filtered = paths.filter(p => p && p.length > 0)
    if (filtered.length === 0) {
      return '.'
    }
    return normalize(filtered.join('\\'))
  }

  function resolve(...paths: string[]): string {
    let resolvedDevice = ''
    let resolvedTail = ''
    let resolvedAbsolute = false

    for (let i = paths.length - 1; i >= -1; i--) {
      let p: string
      if (i >= 0) {
        p = paths[i]
      } else if (!resolvedDevice) {
        p = getHostInfo().cwd
      } else {
        p = `${resolvedDevice}\\`
      }
      if (!p) {
        continue
      }

      const s = toSlash(p)
      let device = ''
      let isAbs = false
      let tail = s

      const uncMatch = /^(\/\/[^/]+\/[^/]+)(\/.*)?$/.exec(s)
      const driveMatch = /^([a-zA-Z]:)(.*)$/.exec(s)
      if (uncMatch) {
        device = uncMatch[1]
        isAbs = true
        tail = uncMatch[2] || ''
      } else if (driveMatch) {
        device = driveMatch[1]
        const rest = driveMatch[2]
        isAbs = rest.startsWith('/')
        tail = isAbs ? rest.slice(1) : rest
      } else if (s.startsWith('/')) {
        isAbs = true
        tail = s.slice(1)
      }

      if (
        device &&
        resolvedDevice &&
        device.toLowerCase() !== resolvedDevice.toLowerCase()
      ) {
        continue
      }
      if (!resolvedDevice && device) {
        resolvedDevice = device
      }
      if (!resolvedAbsolute) {
        resolvedTail = tail + (resolvedTail ? '/' + resolvedTail : '')
        resolvedAbsolute = isAbs
      }
      if (resolvedDevice && resolvedAbsolute) {
        break
      }
    }

    const normTail = normalizeArray(
      resolvedTail.split('/'),
      !resolvedAbsolute
    ).join('\\')

    if (!resolvedDevice && !resolvedAbsolute) {
      return normTail || '.'
    }
    const dev = toBackslash(resolvedDevice)
    return `${dev}${resolvedAbsolute ? '\\' : ''}${normTail}`
  }

  function dirname(p: string): string {
    if (!p) {
      return '.'
    }
    const s = toSlash(p)
    const uncMatch = /^(\/\/[^/]+\/[^/]+)(\/.*)?$/.exec(s)
    if (uncMatch) {
      const root = uncMatch[1]
      const rest = uncMatch[2] || ''
      if (!rest || rest === '/') {
        return toBackslash(root + (rest ? '/' : ''))
      }
      const restDir = posixRef.dirname(rest)
      return toBackslash(root + (restDir === '/' ? '/' : restDir))
    }
    const driveMatch = /^([a-zA-Z]:)(\/.*)?$/.exec(s)
    if (driveMatch) {
      const drive = driveMatch[1]
      const rest = driveMatch[2] || ''
      if (!rest) {
        return drive
      }
      if (rest === '/') {
        return `${drive}\\`
      }
      const restDir = posixRef.dirname(rest)
      return toBackslash(drive + restDir)
    }
    return toBackslash(posixRef.dirname(s))
  }

  function basename(p: string, ext?: string): string {
    return posixRef.basename(toSlash(p), ext)
  }

  function extname(p: string): string {
    return posixRef.extname(toSlash(p))
  }

  function relative(from: string, to: string): string {
    return toBackslash(posixRef.relative(toSlash(from), toSlash(to)))
  }

  function parse(p: string) {
    const res = posixRef.parse(toSlash(p))
    return { ...res, dir: toBackslash(res.dir), root: toBackslash(res.root) }
  }

  function format(obj: {
    dir?: string
    root?: string
    base?: string
    name?: string
    ext?: string
  }): string {
    return toBackslash(posixRef.format(obj))
  }

  return {
    sep,
    delimiter,
    isAbsolute,
    normalize,
    join,
    resolve,
    dirname,
    basename,
    extname,
    relative,
    parse,
    format,
  }
}

export const posix = makePosix()
export const win32 = makeWin32()

const active = getHostInfo().platform === 'win32' ? win32 : posix

export const sep = active.sep
export const delimiter = active.delimiter
export const isAbsolute = active.isAbsolute
export const normalize = active.normalize
export const join = active.join
export const resolve = active.resolve
export const dirname = active.dirname
export const basename = active.basename
export const extname = active.extname
export const relative = active.relative
export const parse = active.parse
export const format = active.format

// eslint-disable-next-line no-restricted-syntax
export default {
  ...active,
  posix,
  win32,
}
