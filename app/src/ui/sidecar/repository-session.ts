import type {
  ICommitSummary,
  IDiffLine,
  IFileDiff,
  IFileSelection,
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

/** Which part of the repository the window shows. */
export type RepositoryView = 'changes' | 'history'

/** Everything the repository screen renders from. */
export interface IRepositorySessionState {
  readonly path: string
  /** Last status read from the sidecar, or null before the first one. */
  readonly status: IRepositoryStatus | null
  /** Which tab the main window shows. */
  readonly view: RepositoryView
  /** Commit history, or null before it has been loaded. */
  readonly history: ReadonlyArray<ICommitSummary> | null
  /** SHA of the commit selected in the history tab, or null. */
  readonly selectedCommit: string | null
  /** Diff of the file opened for line selection, or null. */
  readonly diff: IFileDiff | null
  /** Lines of `diff` selected for staging or discarding. */
  readonly selectedLines: ReadonlySet<number>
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
      view: 'changes',
      history: null,
      selectedCommit: null,
      diff: null,
      selectedLines: new Set(),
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

  /** Read whatever the active tab shows. */
  public async refresh(): Promise<void> {
    if (this.state.view === 'history') {
      await this.loadHistory()
      return
    }

    await this.run(async () => {
      const status = await this.client.request('repository.status', {
        path: this.state.path,
      })

      this.update({ status })
    })
  }

  /** Show the working directory changes. */
  public showChanges(): void {
    if (this.state.view !== 'changes') {
      this.update({ view: 'changes' })
    }
  }

  /** Show the commit history, loading it the first time. */
  public async showHistory(): Promise<void> {
    this.update({ view: 'history' })

    if (this.state.history === null) {
      await this.loadHistory()
    }
  }

  /** Reload the commit history. */
  public async loadHistory(): Promise<void> {
    await this.run(async () => {
      const history = await this.client.request('repository.history', {
        path: this.state.path,
        limit: 50,
      })

      this.update({
        history: history.commits,
        selectedCommit:
          this.state.selectedCommit ?? history.commits[0]?.sha ?? null,
      })
    })
  }

  /** Select a commit in the history list. */
  public selectCommit(sha: string): void {
    this.update({ selectedCommit: sha })
  }

  /** Stage every changed file in full. */
  public async stageAll(): Promise<void> {
    const files = this.allFiles()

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
   * Load a file's diff so its lines can be picked one by one.
   *
   * Every line that can be staged starts out selected, which is what a file
   * means when it is staged in full.
   */
  public async openFile(path: string): Promise<void> {
    await this.run(async () => {
      const diff = await this.client.request('repository.diff', {
        path: this.state.path,
        file: path,
      })

      this.update({ diff, selectedLines: selectableLines(diff) })
    })
  }

  /** Close the open diff without touching the repository. */
  public closeFile(): void {
    if (this.state.diff === null) {
      return
    }

    this.update({ diff: null, selectedLines: new Set() })
  }

  /** Select or deselect one line of the open diff. */
  public toggleLine(lineNumber: number): void {
    const diff = this.state.diff
    if (diff === null) {
      return
    }

    if (
      !diff.lines.some(line => line.number === lineNumber && line.includeable)
    ) {
      return
    }

    const selectedLines = new Set(this.state.selectedLines)

    if (selectedLines.has(lineNumber)) {
      selectedLines.delete(lineNumber)
    } else {
      selectedLines.add(lineNumber)
    }

    this.update({ selectedLines })
  }

  /** Select every line that can be staged. */
  public selectAllLines(): void {
    const diff = this.state.diff
    if (diff === null) {
      return
    }

    this.update({ selectedLines: selectableLines(diff) })
  }

  /** Deselect every line. */
  public selectNoLines(): void {
    if (this.state.diff === null) {
      return
    }

    this.update({ selectedLines: new Set() })
  }

  /** Stage only the selected lines of the open diff. */
  public async stageSelected(): Promise<void> {
    const selection = this.selection()
    if (selection === null) {
      return
    }

    await this.run(async () => {
      const status = await this.client.request('repository.stage', {
        path: this.state.path,
        files: [selection],
      })

      await this.reload(selection.path, status)
    })
  }

  /** Discard only the selected lines of the open diff. */
  public async discardSelected(): Promise<void> {
    const selection = this.selection()
    if (selection === null) {
      return
    }

    await this.run(async () => {
      const status = await this.client.request('repository.discard', {
        path: this.state.path,
        files: [selection],
      })

      await this.reload(selection.path, status)
    })
  }

  /** Stage one file in full. */
  public async stageFile(path: string): Promise<void> {
    await this.run(async () => {
      const status = await this.client.request('repository.stage', {
        path: this.state.path,
        files: [{ path }],
      })

      await this.reload(path, status)
    })
  }

  /** Discard one file in full, including deleting it when it is untracked. */
  public async discardFile(path: string): Promise<void> {
    await this.run(async () => {
      const status = await this.client.request('repository.discard', {
        path: this.state.path,
        files: [{ path }],
      })

      await this.reload(path, status)
    })
  }

  /**
   * Commit every changed file with the given summary and description.
   *
   * Returns the new commit's SHA, or null if the commit failed. Failure is
   * reported through state so the screen can show it inline.
   */
  public async commit(
    summary: string,
    description: string
  ): Promise<string | null> {
    const trimmedSummary = summary.trim()
    if (trimmedSummary.length === 0) {
      this.update({ error: 'Enter a commit summary' })
      return null
    }

    const trimmedDescription = description.trim()
    const message =
      trimmedDescription.length === 0
        ? trimmedSummary
        : `${trimmedSummary}\n\n${trimmedDescription}`

    const files = this.allFiles()
    if (files.length === 0) {
      this.update({ error: 'There are no changes to commit' })
      return null
    }

    return this.run(async () => {
      const result = await this.client.request('repository.commit', {
        path: this.state.path,
        message,
        files,
      })

      this.update({
        status: result.status,
        diff: null,
        selectedLines: new Set(),
        lastCommit: result.sha,
        history: null,
        selectedCommit: null,
      })

      return result.sha
    })
  }

  private allFiles(): ReadonlyArray<IFileSelection> {
    return this.state.status?.files.map(file => ({ path: file.path })) ?? []
  }

  /**
   * The open diff as a request, or null after reporting why there is none.
   *
   * A selection with no lines would be a no-op request, so it is refused here
   * rather than reported as an empty success.
   */
  private selection(): IFileSelection | null {
    const diff = this.state.diff
    if (diff === null) {
      this.update({ error: 'Open a file to choose lines' })
      return null
    }

    const lines = Array.from(this.state.selectedLines).sort((a, b) => a - b)
    if (lines.length === 0) {
      this.update({ error: 'Select at least one line' })
      return null
    }

    return { path: diff.path, lines }
  }

  /**
   * Take the status an operation returned and refresh the open diff from it.
   *
   * The file may be gone from the changed files entirely, in which case there
   * is nothing left to show.
   */
  private async reload(path: string, status: IRepositoryStatus): Promise<void> {
    if (!status.files.some(file => file.path === path)) {
      this.update({ status, diff: null, selectedLines: new Set() })
      return
    }

    const diff = await this.client.request('repository.diff', {
      path: this.state.path,
      file: path,
    })

    this.update({ status, diff, selectedLines: selectableLines(diff) })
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

/** Every line of a diff that can be staged or discarded on its own. */
function selectableLines(diff: IFileDiff): ReadonlySet<number> {
  return new Set(selectable(diff).map(line => line.number))
}

function selectable(diff: IFileDiff): ReadonlyArray<IDiffLine> {
  return diff.lines.filter(line => line.includeable)
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : `${error}`
}
