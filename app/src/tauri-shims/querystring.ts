export function parse(str: string): Record<string, string | string[]> {
  const params = new URLSearchParams(str)
  const out: Record<string, string | string[]> = {}
  params.forEach((v, k) => {
    const existing = out[k]
    if (existing === undefined) {
      out[k] = v
    } else if (Array.isArray(existing)) {
      existing.push(v)
    } else {
      out[k] = [existing, v]
    }
  })
  return out
}

export function stringify(obj: Record<string, any>): string {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) {
      continue
    }
    if (Array.isArray(v)) {
      for (const item of v) {
        params.append(k, String(item))
      }
    } else {
      params.append(k, String(v))
    }
  }
  return params.toString()
}

export function unescape(str: string): string {
  try {
    return decodeURIComponent(str.replace(/\+/g, ' '))
  } catch {
    return str
  }
}

export function escape(str: string): string {
  return encodeURIComponent(str)
}

export const encode = stringify
export const decode = parse

// eslint-disable-next-line no-restricted-syntax
export default { parse, stringify, encode, decode, escape, unescape }
