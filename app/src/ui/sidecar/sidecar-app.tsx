import * as React from 'react'
import type { IDiffLine, IFileChange } from '../../sidecar/protocol'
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

/**
 * The first screen backed by the sidecar rather than a global store.
 *
 * It shows one repository: its branch, its changed files, and a commit form.
 * A file can be opened to stage or discard individual lines. Everything it
 * renders comes from `RepositorySession`, so it stays usable in a window
 * without Node integration.
 */
export function SidecarApp({ session }: ISidecarAppProps) {
  const [state, setState] = React.useState(session.getState())
  const [message, setMessage] = React.useState('')

  React.useEffect(() => {
    setState(session.getState())
    const unsubscribe = session.onDidUpdate(setState)
    session.refresh()

    return unsubscribe
  }, [session])

  const files = state.status?.files ?? []
  const branch = state.status?.branch ?? 'unknown'
  const hasCommits = state.status?.head !== null

  const onRefresh = React.useCallback(() => session.refresh(), [session])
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
  const onMessageChange = React.useCallback(
    (event: React.ChangeEvent<HTMLTextAreaElement>) =>
      setMessage(event.target.value),
    []
  )
  const onCommit = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault()

      if ((await session.commit(message)) !== null) {
        setMessage('')
      }
    },
    [session, message]
  )

  const diff = state.diff
  const selectedCount = state.selectedLines.size
  const noLinesSelected = selectedCount === 0
  const includeableCount =
    diff?.lines.filter(line => line.includeable).length ?? 0

  return (
    <div className="sidecar-app">
      <header className="sidecar-header">
        <div className="sidecar-identity">
          <h1>GitHub Desktop</h1>
          <p className="sidecar-subtitle">Sidecar preview</p>
        </div>
        <button
          type="button"
          className="button-component"
          onClick={onRefresh}
          disabled={state.busy}
        >
          Refresh
        </button>
      </header>

      <section className="sidecar-repository">
        <div className="sidecar-path">{state.path}</div>
        <div className="sidecar-branch">
          <span className="sidecar-branch-name">{branch}</span>
          {!hasCommits && <span className="sidecar-note">No commits yet</span>}
        </div>
      </section>

      {state.error !== null && (
        <p className="sidecar-error" role="alert">
          {state.error}
        </p>
      )}

      <main className="sidecar-changes">
        <h2>
          Changed files
          <span className="sidecar-count">{files.length}</span>
        </h2>

        {files.length === 0 ? (
          <p className="sidecar-note">Working directory is clean.</p>
        ) : (
          <ul className="sidecar-file-list">
            {files.map(file => (
              <FileRow
                key={file.path}
                file={file}
                active={diff !== null && diff.path === file.path}
                disabled={state.busy}
                onOpen={onOpenFile}
                onStage={onStageFile}
                onDiscard={onDiscardFile}
              />
            ))}
          </ul>
        )}

        {diff !== null && (
          <section className="sidecar-diff">
            <header className="sidecar-diff-header">
              <span className="sidecar-diff-path">{diff.path}</span>
              <span className="sidecar-note">
                {selectedCount} of {includeableCount} lines selected
              </span>
            </header>

            <ul className="sidecar-diff-lines">
              {diff.lines.map(line => (
                <DiffLineRow
                  key={line.number}
                  line={line}
                  selected={state.selectedLines.has(line.number)}
                  disabled={state.busy}
                  onToggle={onToggleLine}
                />
              ))}
            </ul>

            <div className="sidecar-actions">
              <button
                type="button"
                className="button-component"
                onClick={onSelectAll}
                disabled={state.busy}
              >
                Select all
              </button>
              <button
                type="button"
                className="button-component"
                onClick={onSelectNone}
                disabled={state.busy}
              >
                Select none
              </button>
              <button
                type="button"
                className="button-component"
                onClick={onStageSelected}
                disabled={state.busy || noLinesSelected}
              >
                Stage selected
              </button>
              <button
                type="button"
                className="button-component"
                onClick={onDiscardSelected}
                disabled={state.busy || noLinesSelected}
              >
                Discard selected
              </button>
              <button
                type="button"
                className="button-component"
                onClick={onCloseFile}
                disabled={state.busy}
              >
                Close
              </button>
            </div>
          </section>
        )}

        <form onSubmit={onCommit}>
          <textarea
            className="sidecar-message"
            value={message}
            placeholder="Summary"
            aria-label="Commit summary"
            onChange={onMessageChange}
            disabled={state.busy}
          />
          <div className="sidecar-actions">
            <button
              type="button"
              className="button-component"
              onClick={onStageAll}
              disabled={state.busy || files.length === 0}
            >
              Stage all
            </button>
            <button
              type="submit"
              className="button-component sidecar-commit"
              disabled={state.busy || files.length === 0}
            >
              Commit all changes to {branch}
            </button>
          </div>
        </form>

        {state.lastCommit !== null && (
          <p className="sidecar-note">
            Committed as <code>{state.lastCommit.slice(0, 7)}</code>
          </p>
        )}
      </main>
    </div>
  )
}

/** Ask before doing something Git cannot undo. */
function confirmDiscard(what: string): boolean {
  return window.confirm(`${what} This cannot be undone.`)
}
