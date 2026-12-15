import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { execFile } from 'child_process'
import { mkdtemp, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import type { AddressInfo } from 'net'
import { promisify } from 'util'

import { createSidecarHostServer, ISidecarProcess } from './sidecar-host'
import { spawnSidecar } from '../app/src/sidecar/stdio-connection'

const projectRoot = resolve(__dirname, '..')
const exec = promisify(execFile)

/** A sidecar that answers every request with a fixed result. */
function echoSidecar(): ISidecarProcess {
  let listener: ((line: string) => void) | undefined

  return {
    write: line => {
      const request = JSON.parse(line) as { id: number }
      queueMicrotask(() =>
        listener?.(
          JSON.stringify({ id: request.id, result: { echoed: request.id } })
        )
      )
    },
    onLine: next => {
      listener = next
    },
  }
}

async function startServer(sidecar: ISidecarProcess, root: string) {
  const server = createSidecarHostServer({
    root,
    repositoryPath: '/repos/example',
    sidecar,
  })

  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  const { port } = server.address() as AddressInfo

  return { server, url: `http://localhost:${port}` }
}

/** Read the next event from a server-sent event stream. */
async function nextEvent(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) {
    throw new Error('No response body')
  }

  const decoder = new TextDecoder()
  let buffer = ''

  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) {
        throw new Error('Event stream ended')
      }

      buffer += decoder.decode(value, { stream: true })
      const match = buffer.match(/data: (.*)\n\n/)
      if (match !== null) {
        return match[1]
      }
    }
  } finally {
    await reader.cancel()
  }
}

describe('sidecar host server', () => {
  it('redirects to the dev page with the repository', async t => {
    const root = await mkdtemp(join(tmpdir(), 'sidecar-host-'))
    const { server, url } = await startServer(echoSidecar(), root)
    t.after(() => server.close())

    const response = await fetch(url, { redirect: 'manual' })

    assert.equal(response.status, 302)
    assert.equal(
      response.headers.get('location'),
      `/dev.html?path=${encodeURIComponent('/repos/example')}`
    )
  })

  it('bridges a posted request to a streamed response', async t => {
    const root = await mkdtemp(join(tmpdir(), 'sidecar-host-'))
    const { server, url } = await startServer(echoSidecar(), root)
    t.after(() => server.close())

    const events = await fetch(`${url}/sidecar/events`)
    const response = nextEvent(events)
    const posted = await fetch(`${url}/sidecar/send`, {
      method: 'POST',
      body: '{"id":7,"method":"repository.status","params":{"path":"/x"}}',
    })

    assert.equal(posted.status, 204)
    assert.deepEqual(JSON.parse(await response), {
      id: 7,
      result: { echoed: 7 },
    })
  })

  it('serves built files and refuses to leave the root', async t => {
    const root = await mkdtemp(join(tmpdir(), 'sidecar-host-'))
    await writeFile(join(root, 'dev.html'), '<div id="root"></div>')
    const { server, url } = await startServer(echoSidecar(), root)
    t.after(() => server.close())

    const page = await fetch(`${url}/dev.html`)
    assert.equal(page.status, 200)
    assert.match(page.headers.get('content-type') ?? '', /text\/html/)
    assert.equal(await page.text(), '<div id="root"></div>')

    const missing = await fetch(`${url}/nope.js`)
    assert.equal(missing.status, 404)

    const traversal = await fetch(`${url}/..%2f..%2fetc%2fpasswd`)
    assert.equal(traversal.status, 403)
  })

  it('reaches a real sidecar through the bridge', async t => {
    const root = await mkdtemp(join(tmpdir(), 'sidecar-host-'))
    const repositoryPath = await mkdtemp(join(tmpdir(), 'sidecar-repo-'))
    await exec('git', ['init', '-q', '-b', 'main'], { cwd: repositoryPath })

    const connection = spawnSidecar(
      process.execPath,
      [
        '--import',
        'tsx',
        join(projectRoot, 'app', 'src', 'sidecar', 'main.ts'),
      ],
      { cwd: projectRoot }
    )
    const server = createSidecarHostServer({
      root,
      repositoryPath,
      sidecar: connection,
    })
    t.after(() => {
      connection.dispose()
      server.close()
    })

    await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
    const { port } = server.address() as AddressInfo
    const url = `http://localhost:${port}`

    const events = await fetch(`${url}/sidecar/events`)
    const response = nextEvent(events)

    await fetch(`${url}/sidecar/send`, {
      method: 'POST',
      body: JSON.stringify({
        id: 1,
        method: 'repository.open',
        params: { path: repositoryPath },
      }),
    })

    const opened = JSON.parse(await response) as {
      id: number
      result: { status: { branch: string } }
    }

    assert.equal(opened.id, 1)
    assert.equal(opened.result.status.branch, 'main')
  })
})
