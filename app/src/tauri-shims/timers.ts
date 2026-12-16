export const setTimeout = globalThis.setTimeout.bind(globalThis)
export const clearTimeout = globalThis.clearTimeout.bind(globalThis)
export const setInterval = globalThis.setInterval.bind(globalThis)
export const clearInterval = globalThis.clearInterval.bind(globalThis)

export function setImmediate(fn: (...args: any[]) => void, ...args: any[]) {
  return globalThis.setTimeout(() => fn(...args), 0)
}

export function clearImmediate(id: any) {
  globalThis.clearTimeout(id)
}

// eslint-disable-next-line no-restricted-syntax
export default {
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  setImmediate,
  clearImmediate,
}
