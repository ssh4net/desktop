import { EventEmitter } from 'events'
import { Buffer } from 'buffer'

// Use ES5-callable constructor functions (not ES2015 `class`) so legacy
// Node stream subclasses like `byline` (`stream.Transform.call(this, opts)` +
// `util.inherits`) work without throwing
// "Class constructor cannot be invoked without 'new'".

export interface IStreamState {
  objectMode: boolean
  encoding: BufferEncoding | null
}

function Stream(this: any): any {
  EventEmitter.call(this)
}
Object.setPrototypeOf(Stream.prototype, EventEmitter.prototype)

Stream.prototype.pipe = function (this: any, dest: any) {
  this.on('data', (chunk: Buffer | string) => {
    dest.write(chunk)
  })
  this.on('end', () => {
    dest.end()
  })
  this.on('error', (err: Error) => {
    dest.emit('error', err)
  })
  dest.emit('pipe', this)
  return dest
}

function ReadableImpl(
  this: any,
  options?: { objectMode?: boolean; encoding?: BufferEncoding }
): any {
  Stream.call(this)
  this.readable = true
  this._readableState = {
    objectMode: Boolean(options?.objectMode),
    encoding: options?.encoding ?? null,
  } as IStreamState
}
Object.setPrototypeOf(ReadableImpl.prototype, Stream.prototype)

ReadableImpl.prototype.setEncoding = function (
  this: any,
  encoding: BufferEncoding
) {
  this._readableState.encoding = encoding
  return this
}

ReadableImpl.prototype.push = function (
  this: any,
  chunk: Buffer | Uint8Array | string | null
): boolean {
  if (chunk === null) {
    this.readable = false
    this.emit('end')
    this.emit('close')
    return false
  }
  let out: any = chunk
  if (!this._readableState.objectMode) {
    out = typeof chunk === 'string' ? chunk : Buffer.from(chunk)
    if (this._readableState.encoding && typeof out !== 'string') {
      out = out.toString(this._readableState.encoding)
    }
  }
  this.emit('data', out)
  return true
}

ReadableImpl.prototype.pause = function (this: any) {
  return this
}

ReadableImpl.prototype.resume = function (this: any) {
  return this
}

ReadableImpl.prototype.destroy = function (this: any, err?: Error) {
  if (err) {
    this.emit('error', err)
  }
  this.readable = false
  this.emit('close')
  return this
}

function WritableImpl(this: any, options?: { objectMode?: boolean }): any {
  Stream.call(this)
  this.writable = true
  this._writableState = {
    objectMode: Boolean(options?.objectMode),
    encoding: null,
  } as IStreamState
}
Object.setPrototypeOf(WritableImpl.prototype, Stream.prototype)

WritableImpl.prototype.write = function (
  this: any,
  chunk: Buffer | Uint8Array | string,
  encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
  cb?: (err?: Error | null) => void
): boolean {
  const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb
  const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8'
  this._write(chunk, encoding, (err?: Error | null) => {
    if (err) {
      this.emit('error', err)
    }
    callback?.(err ?? null)
  })
  return true
}

WritableImpl.prototype._write = function (
  _chunk: Buffer | Uint8Array | string,
  _encoding: BufferEncoding | undefined,
  cb?: (err?: Error | null) => void
): void {
  cb?.(null)
}

WritableImpl.prototype.end = function (
  this: any,
  chunk?: Buffer | Uint8Array | string | (() => void),
  encodingOrCb?: BufferEncoding | (() => void),
  cb?: () => void
) {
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

WritableImpl.prototype._final = function (cb: () => void): void {
  cb()
}

WritableImpl.prototype.destroy = function (this: any, err?: Error) {
  if (err) {
    this.emit('error', err)
  }
  this.writable = false
  this.emit('close')
  return this
}

function Duplex(this: any, options?: any): any {
  ReadableImpl.call(this, options)
  this.writable = true
  this._writableState = {
    objectMode: Boolean(options?.objectMode),
    encoding: null,
  } as IStreamState
}
Object.setPrototypeOf(Duplex.prototype, ReadableImpl.prototype)

Duplex.prototype.write = WritableImpl.prototype.write
Duplex.prototype._write = function (
  this: any,
  chunk: Buffer | Uint8Array | string,
  _encoding: BufferEncoding | undefined,
  cb?: (err?: Error | null) => void
): void {
  this.push(chunk)
  cb?.(null)
}
Duplex.prototype.end = WritableImpl.prototype.end
Duplex.prototype._final = function (this: any, cb: () => void): void {
  this.push(null)
  cb()
}

function Transform(
  this: any,
  options?: {
    objectMode?: boolean
    encoding?: BufferEncoding
    transform?: (
      chunk: any,
      enc: string,
      cb: (err?: Error | null, data?: any) => void
    ) => void
    flush?: (cb: (err?: Error | null, data?: any) => void) => void
  }
): any {
  Duplex.call(this, options)
  if (typeof options?.transform === 'function') {
    this._transform = options.transform
  }
  if (typeof options?.flush === 'function') {
    this._flush = options.flush
  }
}
Object.setPrototypeOf(Transform.prototype, Duplex.prototype)

Transform.prototype._transform = function (
  this: any,
  chunk: any,
  _encoding: string,
  done: (err?: Error | null, data?: any) => void
): void {
  this.push(chunk)
  done()
}

Transform.prototype._write = function (
  this: any,
  chunk: any,
  encoding: string,
  cb?: (err?: Error | null) => void
): void {
  this._transform(
    chunk,
    encoding || 'utf8',
    (err?: Error | null, data?: any) => {
      if (data !== undefined && data !== null) {
        this.push(data)
      }
      cb?.(err ?? null)
    }
  )
}

Transform.prototype._final = function (this: any, cb: () => void): void {
  const finish = (err?: Error | null, data?: any) => {
    if (data !== undefined && data !== null) {
      this.push(data)
    }
    if (err) {
      this.emit('error', err)
    }
    this.push(null)
    cb()
  }
  if (typeof this._flush === 'function') {
    this._flush(finish)
  } else {
    finish()
  }
}

function PassThrough(this: any, options?: any): any {
  Transform.call(this, options)
}
Object.setPrototypeOf(PassThrough.prototype, Transform.prototype)

const StreamCtor = Stream as unknown as new () => EventEmitter & {
  pipe<T>(dest: T): T
}
const ReadableCtor = ReadableImpl as unknown as new (
  options?: any
) => EventEmitter & {
  readable: boolean
  _readableState: IStreamState
  setEncoding(encoding: BufferEncoding): any
  push(chunk: Buffer | Uint8Array | string | null): boolean
  pipe<T>(dest: T): T
  pause(): any
  resume(): any
  destroy(err?: Error): any
}
const WritableCtor = WritableImpl as unknown as new (
  options?: any
) => EventEmitter & {
  writable: boolean
  write(
    chunk: Buffer | Uint8Array | string,
    encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
    cb?: (err?: Error | null) => void
  ): boolean
  _write(
    chunk: Buffer | Uint8Array | string,
    encoding: BufferEncoding | undefined,
    cb?: (err?: Error | null) => void
  ): void
  _final(cb: () => void): void
  end(
    chunk?: Buffer | Uint8Array | string | (() => void),
    encodingOrCb?: BufferEncoding | (() => void),
    cb?: () => void
  ): any
  destroy(err?: Error): any
}
const DuplexCtor = Duplex as unknown as typeof ReadableCtor
const TransformCtor = Transform as unknown as typeof ReadableCtor
const PassThroughCtor = PassThrough as unknown as typeof ReadableCtor

export type Readable = InstanceType<typeof ReadableCtor>
export type Writable = InstanceType<typeof WritableCtor>

export {
  StreamCtor as Stream,
  ReadableCtor as Readable,
  WritableCtor as Writable,
  DuplexCtor as Duplex,
  TransformCtor as Transform,
  PassThroughCtor as PassThrough,
}

// eslint-disable-next-line no-restricted-syntax
export default {
  Stream: StreamCtor,
  Readable: ReadableCtor,
  Writable: WritableCtor,
  Duplex: DuplexCtor,
  Transform: TransformCtor,
  PassThrough: PassThroughCtor,
}
