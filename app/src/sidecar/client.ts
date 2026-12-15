import type {
  ISidecarMethodResults,
  SidecarMethod,
  SidecarParams,
  SidecarResponse,
} from './protocol'

/**
 * A line-oriented link to the sidecar process.
 *
 * Hosts provide this: the desktop app can spawn the sidecar as a child process
 * during development, while a Chromium-free shell forwards the same lines
 * through its own IPC. The client only needs writes and incoming lines, so it
 * has no Node dependency.
 */
export interface ISidecarConnection {
  /** Send one request line. Implementations append the newline. */
  write(line: string): void
  /** Subscribe to response lines. Returns an unsubscribe function. */
  onLine(listener: (line: string) => void): () => void
}

/** An error reported by the sidecar rather than by the connection. */
export class SidecarError extends Error {
  public constructor(
    message: string,
    public readonly remoteStack: string | undefined
  ) {
    super(message)
    this.name = 'SidecarError'
  }
}

/**
 * Client for the sidecar protocol.
 *
 * Requests are matched to responses by id, so callers can issue several
 * without coordinating their order.
 */
export class SidecarClient {
  private nextId = 1
  private readonly connection: ISidecarConnection
  private readonly pending = new Map<
    number,
    {
      resolve: (result: unknown) => void
      reject: (error: Error) => void
    }
  >()
  private readonly unsubscribe: () => void

  public constructor(connection: ISidecarConnection) {
    this.connection = connection
    this.unsubscribe = connection.onLine(line => this.handleLine(line))
  }

  public request<M extends SidecarMethod>(
    method: M,
    params: SidecarParams<M>
  ): Promise<ISidecarMethodResults[M]> {
    const id = this.nextId++
    const response = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
    })

    this.connection.write(JSON.stringify({ id, method, params }))

    return response as Promise<ISidecarMethodResults[M]>
  }

  /** Stop routing responses. Pending requests are rejected. */
  public dispose(): void {
    this.unsubscribe()

    for (const { reject } of this.pending.values()) {
      reject(new Error('Sidecar connection closed'))
    }

    this.pending.clear()
  }

  private handleLine(line: string): void {
    if (line.trim().length === 0) {
      return
    }

    let response: SidecarResponse
    try {
      response = JSON.parse(line)
    } catch {
      // A line the sidecar did not put there cannot be matched to a request.
      return
    }

    const pending = this.pending.get(response.id)
    if (pending === undefined) {
      return
    }

    this.pending.delete(response.id)

    if ('error' in response) {
      pending.reject(
        new SidecarError(response.error.message, response.error.stack)
      )
    } else {
      pending.resolve(response.result)
    }
  }
}
