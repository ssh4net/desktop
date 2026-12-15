import type {
  IRepositoryStatus,
  ISidecarMethodResults,
  SidecarMethod,
  SidecarParams,
} from '../../sidecar/protocol'

/**
 * The part of the sidecar client this screen needs.
 *
 * Keeping it narrow lets tests drive the session with a fake and keeps the
 * session free of any transport concern.
 */
export interface ISidecarRequester {
  request<M extends SidecarMethod>(
    method: M,
    params: SidecarParams<M>
  ): Promise<ISidecarMethodResults[M]>
}

/** Everything the repository screen renders from. */
export interface IRepositorySessionState {
  readonly path: string
  /** Last status read from the sidecar, or null before the first one. */
  readonly status: IRepositoryStatus | null
  /** True while a request is in flight. */
  readonly busy: boolean
  /** Message of the last failed operation, cleared by the next attempt. */
  readonly error: string | null
  /** SHA of the commit most recently created from this screen. */
  readonly lastCommit: string | null
}

/**
 * State and commands for one repository, backed by the sidecar.
 *
 * This is the renderer's first piece of backend-independent state: it holds no
 * Git logic and reaches the backend only through `ISidecarRequester`. The React
 * component subscribes to it instead of reading a global store.
 */
export class RepositorySession {
  private state: IRepositorySessionState
  private inFlight = 0
  private readonly listeners = new Set<
    (state: IRepositorySessionState) => void
  >()

  public constructor(private readonly client: ISidecarRequester, path: string) {
    this.state = {
      path,
      status: null,
      busy: false,
      error: null,
      lastCommit: null,
    }
  }

  public getState(): IRepositorySessionState {
    return this.state
  }

  public onDidUpdate(
    listener: (state: IRepositorySessionState) => void
  ): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Read the repository status. */
  public async refresh(): Promise<void> {
    await this.run(async () => {
      const status = await this.client.request('repository.status', {
        path: this.state.path,
      })

      this.update({ status })
    })
  }

  /** Stage every changed file in full. */
  public async stageAll(): Promise<void> {
    const files = this.state.status?.files.map(file => file.path) ?? []

    if (files.length === 0) {
      this.update({ error: 'There are no changed files to stage' })
      return
    }

    await this.run(async () => {
      const status = await this.client.request('repository.stage', {
        path: this.state.path,
        files,
      })

      this.update({ status })
    })
  }

  /**
   * Commit every changed file with the given message.
   *
   * Returns the new commit's SHA, or null if the commit failed. Failure is
   * reported through state so the screen can show it inline.
   */
  public async commit(message: string): Promise<string | null> {
    const trimmed = message.trim()
    if (trimmed.length === 0) {
      this.update({ error: 'Enter a commit message' })
      return null
    }

    const files = this.state.status?.files.map(file => file.path) ?? []
    if (files.length === 0) {
      this.update({ error: 'There are no changes to commit' })
      return null
    }

    return this.run(async () => {
      const result = await this.client.request('repository.commit', {
        path: this.state.path,
        message: trimmed,
        files,
      })

      this.update({ status: result.status, lastCommit: result.sha })

      return result.sha
    })
  }

  private async run<T>(operation: () => Promise<T>): Promise<T | null> {
    this.inFlight++
    this.update({ busy: true, error: null })

    try {
      return await operation()
    } catch (error) {
      this.update({ error: describe(error) })
      return null
    } finally {
      this.inFlight--
      this.update({ busy: this.inFlight > 0 })
    }
  }

  private update(patch: Partial<IRepositorySessionState>): void {
    this.state = { ...this.state, ...patch }

    for (const listener of this.listeners) {
      listener(this.state)
    }
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : `${error}`
}
