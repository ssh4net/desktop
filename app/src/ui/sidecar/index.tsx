import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { SidecarClient } from '../../sidecar/client'
import { connectionFromBridge, readRepositoryPath } from './bridge'
import { RepositorySession } from './repository-session'
import { SidecarApp } from './sidecar-app'

require('../../../styles/sidecar.scss')

/**
 * Entry point for the sidecar-backed window.
 *
 * The host opens this page with `?path=<repository>`. It supplies the sidecar
 * link as `window.desktopSidecar`; without it the page explains what is
 * missing instead of failing later on a request.
 */
function render() {
  const root = document.getElementById('root') ?? document.body
  const hostError = window.desktopSidecarHostError
  const path = readRepositoryPath(
    window.location.search,
    window.desktopSidecarPath
  )
  const bridge = window.desktopSidecar

  if (hostError !== undefined && hostError.length > 0) {
    ReactDOM.render(
      <div className="sidecar-message-window" role="alert">
        <h1>The repository backend could not start</h1>
        <p>
          <code>{hostError}</code>
        </p>
      </div>,
      root
    )
    return
  }

  if (path === null) {
    ReactDOM.render(
      <p className="sidecar-message-window">
        Open this window with <code>?path=</code> set to a repository.
      </p>,
      root
    )
    return
  }

  if (bridge === undefined) {
    ReactDOM.render(
      <p className="sidecar-message-window">
        This build has no sidecar host, so it cannot read repositories.
      </p>,
      root
    )
    return
  }

  const client = new SidecarClient(connectionFromBridge(bridge))
  const session = new RepositorySession(client, path)

  ReactDOM.render(<SidecarApp session={session} />, root)
}

render()
