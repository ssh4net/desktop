import { EventEmitter } from 'events'

export function isIPv4(input: string): boolean {
  const parts = input.split('.')
  if (parts.length !== 4) {
    return false
  }
  return parts.every(p => /^\d+$/.test(p) && Number(p) >= 0 && Number(p) <= 255)
}

export function isIPv6(input: string): boolean {
  return input.includes(':')
}

export function isIP(input: string): 0 | 4 | 6 {
  if (isIPv4(input)) {
    return 4
  }
  if (isIPv6(input)) {
    return 6
  }
  return 0
}

export class Socket extends EventEmitter {
  public write() {
    return true
  }
  public end() {
    return this
  }
  public destroy() {
    return this
  }
}

export class Server extends EventEmitter {
  public listen(_port?: number, _host?: string, cb?: () => void) {
    cb?.()
    return this
  }
  public address() {
    return { port: 0, family: 'IPv4', address: '127.0.0.1' }
  }
  public close(cb?: () => void) {
    cb?.()
    return this
  }
  public unref() {
    return this
  }
}

export function createServer(_listener?: (socket: Socket) => void): Server {
  return new Server()
}

// eslint-disable-next-line no-restricted-syntax
export default {
  isIPv4,
  isIPv6,
  isIP,
  Socket,
  Server,
  createServer,
}
