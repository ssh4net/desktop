import * as bufferPkg from '../../node_modules/buffer/index.js'

const raw = bufferPkg as any
export const Buffer = bufferPkg.Buffer
export const SlowBuffer = raw.SlowBuffer ?? bufferPkg.Buffer
export const INSPECT_MAX_BYTES = raw.INSPECT_MAX_BYTES ?? 50
export const kMaxLength = raw.kMaxLength ?? 0x7fffffff
export const kStringMaxLength = 0x1fffffe8

// eslint-disable-next-line no-restricted-syntax
export default {
  ...bufferPkg,
  SlowBuffer,
  INSPECT_MAX_BYTES,
  kMaxLength,
  kStringMaxLength,
}
