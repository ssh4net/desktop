const APP_SENTINEL = '/__app__'

export const URL = globalThis.URL
export const URLSearchParams = globalThis.URLSearchParams

export function pathToFileURL(filePath: string): URL {
  const normalized = filePath.replace(/\\/g, '/')
  const stripped = /^[a-zA-Z]:\//.test(normalized)
    ? normalized.slice(2)
    : normalized

  // Assets resolved relative to `__dirname` (defined as `/__app__` in
  // `webpack.tauri.ts`) live inside Tauri's embedded `frontendDist`.
  if (stripped === APP_SENTINEL || stripped.startsWith(`${APP_SENTINEL}/`)) {
    const rel = stripped.slice(APP_SENTINEL.length).replace(/^\/+/, '')
    const base =
      typeof window !== 'undefined' && window.location?.href
        ? window.location.href
        : 'http://tauri.localhost/'
    return new globalThis.URL(rel, base)
  }

  const encoded = normalized
    .split('/')
    .map((segment, index) =>
      index === 0 && /^[a-zA-Z]:$/.test(segment)
        ? segment
        : encodeURIComponent(segment)
    )
    .join('/')
  const prefix = encoded.startsWith('/') ? 'file://' : 'file:///'
  return new globalThis.URL(`${prefix}${encoded}`)
}

export function fileURLToPath(input: string | URL): string {
  const u = typeof input === 'string' ? new globalThis.URL(input) : input
  const decoded = decodeURIComponent(u.pathname)
  if (/^\/[a-zA-Z]:\//.test(decoded)) {
    return decoded.slice(1).replace(/\//g, '\\')
  }
  return decoded
}

export interface IUrlObject {
  protocol?: string | null
  slashes?: boolean | null
  auth?: string | null
  host?: string | null
  port?: string | null
  hostname?: string | null
  hash?: string | null
  search?: string | null
  query?: string | Record<string, string | string[]> | null
  pathname?: string | null
  path?: string | null
  href?: string
}

export function parse(urlStr: string, parseQueryString = false): IUrlObject {
  try {
    const u = new globalThis.URL(urlStr)
    const auth = u.username
      ? u.password
        ? `${u.username}:${u.password}`
        : u.username
      : null
    let query: string | Record<string, string> | null = u.search
      ? u.search.slice(1)
      : null
    if (parseQueryString) {
      const obj: Record<string, string> = {}
      u.searchParams.forEach((v, k) => {
        obj[k] = v
      })
      query = obj
    }
    return {
      protocol: u.protocol,
      slashes: true,
      auth,
      host: u.host,
      port: u.port || null,
      hostname: u.hostname,
      hash: u.hash || null,
      search: u.search || null,
      query,
      pathname: u.pathname,
      path: u.pathname + u.search,
      href: u.href,
    }
  } catch {
    return {
      protocol: null,
      slashes: null,
      auth: null,
      host: null,
      port: null,
      hostname: null,
      hash: null,
      search: null,
      query: parseQueryString ? {} : null,
      pathname: urlStr,
      path: urlStr,
      href: urlStr,
    }
  }
}

export function format(urlObj: IUrlObject | URL): string {
  if (urlObj instanceof globalThis.URL) {
    return urlObj.toString()
  }
  if (urlObj.href) {
    return urlObj.href
  }
  const protocol = urlObj.protocol
    ? `${urlObj.protocol.replace(/:$/, '')}:`
    : ''
  const slashes =
    urlObj.slashes || protocol === 'http:' || protocol === 'https:' ? '//' : ''
  const auth = urlObj.auth ? `${urlObj.auth}@` : ''
  const host =
    urlObj.host ||
    (urlObj.hostname
      ? `${urlObj.hostname}${urlObj.port ? `:${urlObj.port}` : ''}`
      : '')
  const pathname = urlObj.pathname || ''
  const search = urlObj.search || ''
  const hash = urlObj.hash || ''
  return `${protocol}${slashes}${auth}${host}${pathname}${search}${hash}`
}

export function resolve(from: string, to: string): string {
  try {
    return new globalThis.URL(to, from).toString()
  } catch {
    return to
  }
}

// eslint-disable-next-line no-restricted-syntax
export default {
  URL,
  URLSearchParams,
  pathToFileURL,
  fileURLToPath,
  parse,
  format,
  resolve,
}
