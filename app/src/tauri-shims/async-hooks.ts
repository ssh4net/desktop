export interface IAsyncHook {
  enable(): IAsyncHook
  disable(): IAsyncHook
}

export function createHook(_callbacks?: Record<string, unknown>): IAsyncHook {
  const hook: IAsyncHook = {
    enable: () => hook,
    disable: () => hook,
  }
  return hook
}

export function executionAsyncId(): number {
  return 1
}

export function triggerAsyncId(): number {
  return 0
}

export class AsyncLocalStorage<T> {
  private store: T | undefined = undefined

  public getStore(): T | undefined {
    return this.store
  }

  public run<R>(store: T, callback: (...args: any[]) => R, ...args: any[]): R {
    const prev = this.store
    this.store = store
    try {
      return callback(...args)
    } finally {
      this.store = prev
    }
  }

  public exit<R>(callback: (...args: any[]) => R, ...args: any[]): R {
    const prev = this.store
    this.store = undefined
    try {
      return callback(...args)
    } finally {
      this.store = prev
    }
  }

  public enterWith(store: T): void {
    this.store = store
  }

  public disable(): void {
    this.store = undefined
  }
}

// eslint-disable-next-line no-restricted-syntax
export default {
  createHook,
  executionAsyncId,
  triggerAsyncId,
  AsyncLocalStorage,
}
