import * as React from 'react'
import type {
  ICommitSummary,
  IDiffLine,
  IFileChange,
} from '../../sidecar/protocol'
import { RepositorySession } from './repository-session'

export interface ISidecarAppProps {
  readonly session: RepositorySession
}

interface IFileRowProps {
  readonly file: IFileChange
  /** Whether this file's diff is the one on screen. */
  readonly active: boolean
  readonly disabled: boolean
  readonly onOpen: (path: string) => void
  readonly onStage: (path: string) => void
  readonly onDiscard: (path: string) => void
}

/** One changed file: open its diff, or act on the whole file. */
class FileRow extends React.Component<IFileRowProps> {
  private onOpen = () => this.props.onOpen(this.props.file.path)
  private onStage = () => this.props.onStage(this.props.file.path)
  private onDiscard = () => this.props.onDiscard(this.props.file.path)

  public render() {
    const { file, active, disabled } = this.props

    return (
      <li className={active ? 'sidecar-file active' : 'sidecar-file'}>
        <button
          type="button"
          className="sidecar-file-select"
          onClick={this.onOpen}
          disabled={disabled}
          aria-pressed={active}
        >
          <span className={`sidecar-file-kind kind-${file.kind}`}>
            {file.kind}
          </span>
          <span className="sidecar-file-path">{file.path}</span>
        </button>
        <span className="sidecar-file-actions">
          <button
            type="button"
            className="sidecar-file-action"
            onClick={this.onStage}
            disabled={disabled}
          >
            Stage
          </button>
          <button
            type="button"
            className="sidecar-file-action"
            onClick={this.onDiscard}
            disabled={disabled}
          >
            Discard
          </button>
        </span>
      </li>
    )
  }
}

interface IDiffLineRowProps {
  readonly line: IDiffLine
  readonly selected: boolean
  readonly disabled: boolean
  readonly onToggle: (lineNumber: number) => void
}

/** One line of a diff, with a checkbox when it can be picked on its own. */
class DiffLineRow extends React.Component<IDiffLineRowProps> {
  private onToggle = () => this.props.onToggle(this.props.line.number)

  public render() {
    const { line, selected, disabled } = this.props

    if (line.kind === 'Hunk') {
      return <li className="sidecar-diff-hunk">{line.text}</li>
    }

    return (
      <li className={`sidecar-diff-line kind-${line.kind}`}>
        <input
          type="checkbox"
          className="sidecar-diff-check"
          checked={selected}
          onChange={this.onToggle}
          disabled={disabled || !line.includeable}
          aria-label={`Line ${line.number}`}
        />
        <span className="sidecar-diff-text">{line.text}</span>
      </li>
    )
  }
}

interface ICommitRowProps {
  readonly commit: ICommitSummary
  readonly selected: boolean
  readonly onSelect: (sha: string) => void
}

/** One entry in the history list. */
class CommitRow extends React.Component<ICommitRowProps> {
  private onSelect = () => this.props.onSelect(this.props.commit.sha)

  public render() {
    const { commit, selected } = this.props

    return (
      <li className={selected ? 'sidecar-commit active' : 'sidecar-commit'}>
        <button
          type="button"
          className="sidecar-commit-select"
          onClick={this.onSelect}
          aria-pressed={selected}
        >
          <span className="sidecar-commit-summary">{commit.summary}</span>
          <span className="sidecar-commit-meta">
            {commit.author} · {formatDate(commit.date)}
          </span>
          <span className="sidecar-commit-sha">{commit.shortSha}</span>
        </button>
      </li>
    )
  }
}

/**
 * The main window: one repository, shown as changes or history.
 *
 * Everything it renders comes from `RepositorySession`, which reaches the
 * backend through the sidecar protocol. The layout mirrors the real app: title
 * bar, Changes/History tabs, and a sidebar next to the detail pane.
 */
export function SidecarApp({ session }: ISidecarAppProps) {
  const [state, setState] = React.useState(session.getState())
  const [summary, setSummary] = React.useState('')
  const [description, setDescription] = React.useState('')

  React.useEffect(() => {
    setState(session.getState())
    const unsubscribe = session.onDidUpdate(setState)
    session.refresh()

    return unsubscribe
  }, [session])

  const files = state.status?.files ?? []
  const branch = state.status?.branch ?? 'unknown'
  const selectedCommit =
    state.history?.find(commit => commit.sha === state.selectedCommit) ?? null

  const onRefresh = React.useCallback(() => session.refresh(), [session])
  const onShowChanges = React.useCallback(
    () => session.showChanges(),
    [session]
  )
  const onShowHistory = React.useCallback(() => {
    session.showHistory()
  }, [session])
  const onSelectCommit = React.useCallback(
    (sha: string) => session.selectCommit(sha),
    [session]
  )
  const onStageAll = React.useCallback(() => session.stageAll(), [session])
  const onOpenFile = React.useCallback(
    (path: string) => session.openFile(path),
    [session]
  )
  const onCloseFile = React.useCallback(() => session.closeFile(), [session])
  const onStageFile = React.useCallback(
    (path: string) => session.stageFile(path),
    [session]
  )
  const onDiscardFile = React.useCallback(
    (path: string) => {
      if (confirmDiscard(`Discard every change to ${path}?`)) {
        session.discardFile(path)
      }
    },
    [session]
  )
  const onToggleLine = React.useCallback(
    (lineNumber: number) => session.toggleLine(lineNumber),
    [session]
  )
  const onSelectAll = React.useCallback(
    () => session.selectAllLines(),
    [session]
  )
  const onSelectNone = React.useCallback(
    () => session.selectNoLines(),
    [session]
  )
  const onStageSelected = React.useCallback(
    () => session.stageSelected(),
    [session]
  )
  const onDiscardSelected = React.useCallback(() => {
    const open = session.getState().diff
    if (open === null) {
      return
    }

    if (confirmDiscard(`Discard the selected lines of ${open.path}?`)) {
      session.discardSelected()
    }
  }, [session])
  const onSummaryChange = React.useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) =>
      setSummary(event.target.value),
    []
  )
  const onDescriptionChange = React.useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) =>
      setDescription(event.target.value),
    []
  )
  const onCommit = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault()

      if (
        (await session.commit(summary, description)) !== null &&
        session.getState().error === null
      ) {
        setSummary('')
        setDescription('')
      }
    },
    [session, summary, description]
  )

  const diff = state.diff

  return (
    <div className="sidecar-app">
      <header className="sidecar-titlebar">
        <span className="sidecar-app-name">GitHub Desktop</span>
        <span className="sidecar-repository-path">{state.path}</span>
        <span className="sidecar-branch">{branch}</span>
        <button
          type="button"
          className="sidecar-refresh"
          onClick={onRefresh}
          disabled={state.busy}
        >
          Refresh
        </button>
      </header>

      <div className="sidecar-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={state.view === 'changes'}
          className={
            state.view === 'changes' ? 'sidecar-tab active' : 'sidecar-tab'
          }
          onClick={onShowChanges}
        >
          Changes
          <span className="sidecar-tab-count">{files.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={state.view === 'history'}
          className={
            state.view === 'history' ? 'sidecar-tab active' : 'sidecar-tab'
          }
          onClick={onShowHistory}
        >
          History
        </button>
      </div>

      {state.error !== null && (
        <p className="sidecar-error" role="alert">
          {state.error}
        </p>
      )}

      <div className="sidecar-body">
        {state.view === 'changes' ? (
          <ChangesView
            files={files}
            branch={branch}
            busy={state.busy}
            diff={diff}
            selectedLines={state.selectedLines}
            summary={summary}
            description={description}
            lastCommit={state.lastCommit}
            onOpenFile={onOpenFile}
            onStageFile={onStageFile}
            onDiscardFile={onDiscardFile}
            onStageAll={onStageAll}
            onToggleLine={onToggleLine}
            onSelectAll={onSelectAll}
            onSelectNone={onSelectNone}
            onStageSelected={onStageSelected}
            onDiscardSelected={onDiscardSelected}
            onCloseFile={onCloseFile}
            onSummaryChange={onSummaryChange}
            onDescriptionChange={onDescriptionChange}
            onCommit={onCommit}
          />
        ) : (
          <HistoryView
            commits={state.history}
            selected={selectedCommit}
            onSelect={onSelectCommit}
          />
        )}
      </div>
    </div>
  )
}

interface IChangesViewProps {
  readonly files: ReadonlyArray<IFileChange>
  readonly branch: string
  readonly busy: boolean
  readonly diff: {
    readonly path: string
    readonly lines: ReadonlyArray<IDiffLine>
  } | null
  readonly selectedLines: ReadonlySet<number>
  readonly summary: string
  readonly description: string
  readonly lastCommit: string | null
  readonly onOpenFile: (path: string) => void
  readonly onStageFile: (path: string) => void
  readonly onDiscardFile: (path: string) => void
  readonly onStageAll: () => void
  readonly onToggleLine: (lineNumber: number) => void
  readonly onSelectAll: () => void
  readonly onSelectNone: () => void
  readonly onStageSelected: () => void
  readonly onDiscardSelected: () => void
  readonly onCloseFile: () => void
  readonly onSummaryChange: (event: React.ChangeEvent<HTMLInputElement>) => void
  readonly onDescriptionChange: (
    event: React.ChangeEvent<HTMLTextAreaElement>
  ) => void
  readonly onCommit: (event: React.FormEvent<HTMLFormElement>) => void
}

function ChangesView(props: IChangesViewProps) {
  const {
    files,
    branch,
    busy,
    diff,
    selectedLines,
    summary,
    description,
    lastCommit,
  } = props

  const includeableCount =
    diff?.lines.filter(line => line.includeable).length ?? 0

  return (
    <>
      <aside className="sidecar-sidebar">
        <div className="sidecar-sidebar-header">
          <h2>
            Changed files
            <span className="sidecar-count">{files.length}</span>
          </h2>
        </div>

        {files.length === 0 ? (
          <p className="sidecar-note">Working directory is clean.</p>
        ) : (
          <ul className="sidecar-file-list">
            {files.map(file => (
              <FileRow
                key={file.path}
                file={file}
                active={diff !== null && diff.path === file.path}
                disabled={busy}
                onOpen={props.onOpenFile}
                onStage={props.onStageFile}
                onDiscard={props.onDiscardFile}
              />
            ))}
          </ul>
        )}

        <form className="sidecar-commit-form" onSubmit={props.onCommit}>
          <input
            className="sidecar-summary"
            type="text"
            value={summary}
            placeholder="Summary"
            aria-label="Commit summary"
            onChange={props.onSummaryChange}
            disabled={busy}
          />
          <textarea
            className="sidecar-description"
            value={description}
            placeholder="Description"
            aria-label="Commit description"
            onChange={props.onDescriptionChange}
            disabled={busy}
          />
          <div className="sidecar-commit-actions">
            <button
              type="button"
              className="sidecar-secondary"
              onClick={props.onStageAll}
              disabled={busy || files.length === 0}
            >
              Stage all
            </button>
            <button
              type="submit"
              className="sidecar-primary"
              disabled={busy || files.length === 0}
            >
              Commit to {branch}
            </button>
          </div>
          {lastCommit !== null && (
            <p className="sidecar-note">
              Committed as <code>{lastCommit.slice(0, 7)}</code>
            </p>
          )}
        </form>
      </aside>

      <section className="sidecar-detail">
        {diff === null ? (
          <p className="sidecar-empty">Select a file to see its diff.</p>
        ) : (
          <>
            <header className="sidecar-diff-header">
              <span className="sidecar-diff-path">{diff.path}</span>
              <span className="sidecar-note">
                {selectedLines.size} of {includeableCount} lines selected
              </span>
            </header>

            <ul className="sidecar-diff-lines">
              {diff.lines.map(line => (
                <DiffLineRow
                  key={line.number}
                  line={line}
                  selected={selectedLines.has(line.number)}
                  disabled={busy}
                  onToggle={props.onToggleLine}
                />
              ))}
            </ul>

            <div className="sidecar-diff-actions">
              <button
                type="button"
                className="sidecar-secondary"
                onClick={props.onSelectAll}
                disabled={busy}
              >
                Select all
              </button>
              <button
                type="button"
                className="sidecar-secondary"
                onClick={props.onSelectNone}
                disabled={busy}
              >
                Select none
              </button>
              <button
                type="button"
                className="sidecar-primary"
                onClick={props.onStageSelected}
                disabled={busy || selectedLines.size === 0}
              >
                Stage selected
              </button>
              <button
                type="button"
                className="sidecar-secondary"
                onClick={props.onDiscardSelected}
                disabled={busy || selectedLines.size === 0}
              >
                Discard selected
              </button>
              <button
                type="button"
                className="sidecar-secondary"
                onClick={props.onCloseFile}
                disabled={busy}
              >
                Close
              </button>
            </div>
          </>
        )}
      </section>
    </>
  )
}

interface IHistoryViewProps {
  readonly commits: ReadonlyArray<ICommitSummary> | null
  readonly selected: ICommitSummary | null
  readonly onSelect: (sha: string) => void
}

function HistoryView(props: IHistoryViewProps) {
  const { commits, selected } = props

  return (
    <>
      <aside className="sidecar-sidebar">
        <div className="sidecar-sidebar-header">
          <h2>History</h2>
        </div>

        {commits === null ? (
          <p className="sidecar-note">Loading history…</p>
        ) : commits.length === 0 ? (
          <p className="sidecar-note">No commits yet.</p>
        ) : (
          <ul className="sidecar-commit-list">
            {commits.map(commit => (
              <CommitRow
                key={commit.sha}
                commit={commit}
                selected={commit.sha === selected?.sha}
                onSelect={props.onSelect}
              />
            ))}
          </ul>
        )}
      </aside>

      <section className="sidecar-detail">
        {selected === null ? (
          <p className="sidecar-empty">Select a commit to see its details.</p>
        ) : (
          <article className="sidecar-commit-detail">
            <h3>{selected.summary}</h3>
            <p className="sidecar-commit-meta">
              {selected.author} · {formatDate(selected.date)}
            </p>
            <p className="sidecar-commit-sha-full">
              <code>{selected.sha}</code>
            </p>
            {selected.body.length > 0 && <pre>{selected.body}</pre>}
          </article>
        )}
      </section>
    </>
  )
}

/** Ask before doing something Git cannot undo. */
function confirmDiscard(what: string): boolean {
  return window.confirm(`${what} This cannot be undone.`)
}

function formatDate(iso: string): string {
  const date = new Date(iso)

  return Number.isNaN(date.valueOf())
    ? iso
    : date.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
}
