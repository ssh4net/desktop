import { EventEmitter } from 'events'
import { Buffer } from 'buffer'

export class Stream extends EventEmitter {
  public pipe<T extends Writable>(dest: T): T {
    this.on('data', (chunk: Buffer | string) => {
      dest.write(chunk)
    })
    this.on('end', () => {
      dest.end()
    })
    this.on('error', (err: Error) => {
      dest.emit('error', err)
    })
    return dest
  }
}

export class Readable extends Stream {
  private _encoding: BufferEncoding | null = null
  public readable = true

  public setEncoding(encoding: BufferEncoding): this {
    this._encoding = encoding
    return this
  }

  public push(chunk: Buffer | Uint8Array | string | null): boolean {
    if (chunk === null) {
      this.readable = false
      this.emit('end')
      this.emit('close')
      return false
    }
    let out: Buffer | string =
      typeof chunk === 'string' ? chunk : Buffer.from(chunk)
    if (this._encoding && typeof out !== 'string') {
      out = out.toString(this._encoding)
    }
    this.emit('data', out)
    return true
  }

  public pause(): this {
    return this
  }

  public resume(): this {
    return this
  }

  public destroy(err?: Error): this {
    if (err) {
      this.emit('error', err)
    }
    this.readable = false
    this.emit('close')
    return this
  }
}

export class Writable extends Stream {
  public writable = true

  public write(
    chunk: Buffer | Uint8Array | string,
    encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
    cb?: (err?: Error | null) => void
  ): boolean {
    const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb
    const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined
    this._write(chunk, encoding, callback)
    return true
  }

  protected _write(
    _chunk: Buffer | Uint8Array | string,
    _encoding: BufferEncoding | undefined,
    cb?: (err?: Error | null) => void
  ): void {
    cb?.(null)
  }

  public end(
    chunk?: Buffer | Uint8Array | string | (() => void),
    encodingOrCb?: BufferEncoding | (() => void),
    cb?: () => void
  ): this {
    let callback = cb
    if (typeof chunk === 'function') {
      callback = chunk
    } else if (chunk !== undefined) {
      const enc = typeof encodingOrCb === 'string' ? encodingOrCb : undefined
      if (typeof encodingOrCb === 'function') {
        callback = encodingOrCb
      }
      this.write(chunk, enc)
    }
    this.writable = false
    this._final(() => {
      this.emit('finish')
      this.emit('close')
      callback?.()
    })
    return this
  }

  protected _final(cb: () => void): void {
    cb()
  }

  public destroy(err?: Error): this {
    if (err) {
      this.emit('error', err)
    }
    this.writable = false
    this.emit('close')
    return this
  }
}

export class Duplex extends Readable {
  public writable = true
  public write(
    chunk: Buffer | Uint8Array | string,
    encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
    cb?: (err?: Error | null) => void
  ): boolean {
    const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb
    this.push(chunk)
    callback?.(null)
    return true
  }
  public end(
    chunk?: Buffer | Uint8Array | string | (() => void),
    _enc?: BufferEncoding | (() => void),
    cb?: () => void
  ): this {
    if (chunk !== undefined && typeof chunk !== 'function') {
      this.push(chunk)
    }
    this.push(null)
    this.emit('finish')
    if (typeof chunk === 'function') {
      chunk()
    } else {
      cb?.()
    }
    return this
  }
}

export class PassThrough extends Duplex {}
export class Transform extends Duplex {}

// eslint-disable-next-line no-restricted-syntax
export default {
  Stream,
  Readable,
  Writable,
  Duplex,
  PassThrough,
  Transform,
}
