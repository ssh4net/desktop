import { Buffer } from 'buffer'

export class StringDecoder {
  private readonly decoder: TextDecoder

  public constructor(encoding: string = 'utf8') {
    const label = encoding === 'utf8' ? 'utf-8' : encoding
    this.decoder = new TextDecoder(label)
  }

  public write(buf: Buffer | Uint8Array | string): string {
    if (typeof buf === 'string') {
      return buf
    }
    return this.decoder.decode(buf, { stream: true })
  }

  public end(buf?: Buffer | Uint8Array | string): string {
    const prefix = buf !== undefined ? this.write(buf) : ''
    return prefix + this.decoder.decode()
  }
}

// eslint-disable-next-line no-restricted-syntax
export default { StringDecoder }
