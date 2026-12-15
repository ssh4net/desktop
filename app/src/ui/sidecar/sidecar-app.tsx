import * as React from 'react'
import { RepositorySession } from './repository-session'

export interface ISidecarAppProps {
  readonly session: RepositorySession
}

/**
 * The first screen backed by the sidecar rather than a global store.
 *
 * It shows one repository: its branch, its changed files, and a commit form.
 * Everything it renders comes from `RepositorySession`, so it stays usable in a
 * window without Node integration.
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
              <li key={file.path}>
                <span className={`sidecar-file-kind kind-${file.kind}`}>
                  {file.kind}
                </span>
                <span className="sidecar-file-path">{file.path}</span>
              </li>
            ))}
          </ul>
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
              Commit to {branch}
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
