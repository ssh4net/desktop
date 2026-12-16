import { describe, it } from 'node:test'
import assert from 'node:assert'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exec } from 'dugite'
import { handleSidecarRequest } from '../../src/sidecar/server'
import { handleSidecarLine } from '../../src/sidecar/line-protocol'
import type {
  ICommitResult,
  IRepositoryHistory,
  IRepositoryInfo,
} from '../../src/sidecar/protocol'
import { setupEmptyRepository } from '../helpers/repositories'
import { createTempDirectory } from '../helpers/temp'

describe('sidecar repository service', () => {
  it('opens, stages, and commits a change', async t => {
    const repository = await setupEmptyRepository(t)
    await exec(['config', 'user.name', 'Sidecar Test'], repository.path)
    await exec(['config', 'user.email', 'sidecar@example.com'], repository.path)
    await writeFile(join(repository.path, 'hello.txt'), 'hello\n')

    const opened = await handleSidecarRequest({
      id: 1,
      method: 'repository.open',
      params: { path: repository.path },
    })

    assert.ok(
      'result' in opened,
      `expected repository.open to succeed: ${JSON.stringify(opened)}`
    )
    const info = opened.result as IRepositoryInfo
    assert.equal(info.path, repository.path)
    assert.equal(info.status.files.length, 1)
    assert.equal(info.status.files[0].path, 'hello.txt')
    assert.equal(info.status.files[0].kind, 'Untracked')

    const staged = await handleSidecarRequest({
      id: 2,
      method: 'repository.stage',
      params: { path: repository.path, files: [{ path: 'hello.txt' }] },
    })

    assert.ok('result' in staged, 'expected repository.stage to succeed')
    assert.equal(
      (staged.result as IRepositoryInfo['status']).files[0].selection,
      'All'
    )

    const committed = await handleSidecarRequest({
      id: 3,
      method: 'repository.commit',
      params: {
        path: repository.path,
        message: 'Add hello',
        files: [{ path: 'hello.txt' }],
      },
    })

    assert.ok('result' in committed, 'expected repository.commit to succeed')
    const result = committed.result as ICommitResult
    assert.match(result.sha, /^[0-9a-f]{40}$/)
    assert.equal(result.status.files.length, 0)

    const log = await exec(['log', '-1', '--format=%s'], repository.path)
    assert.equal(log.stdout.trim(), 'Add hello')

    const history = await handleSidecarRequest({
      id: 5,
      method: 'repository.history',
      params: { path: repository.path },
    })

    assert.ok('result' in history, 'expected repository.history to succeed')
    const commits = (history.result as IRepositoryHistory).commits
    assert.equal(commits.length, 1)
    assert.match(commits[0].sha, /^[0-9a-f]{40}$/)
    assert.equal(commits[0].summary, 'Add hello')
    assert.equal(commits[0].author, 'Sidecar Test')
    assert.equal(commits[0].body, '')
    assert.match(commits[0].date, /^\d{4}-\d{2}-\d{2}T/)
  })

  it('reports an error for a directory that is not a repository', async t => {
    const directory = await createTempDirectory(t)

    const response = await handleSidecarRequest({
      id: 4,
      method: 'repository.status',
      params: { path: directory },
    })

    assert.ok('error' in response, 'expected repository.status to fail')
    assert.equal(typeof response.error.message, 'string')
  })

  it('answers a request line with a response line', async t => {
    const repository = await setupEmptyRepository(t)

    const response = await handleSidecarLine(
      JSON.stringify({
        id: 7,
        method: 'repository.status',
        params: { path: repository.path },
      })
    )

    assert.ok(response !== null, 'expected a response for a request line')
    const parsed = JSON.parse(response) as { id: number; result: unknown }
    assert.equal(parsed.id, 7)
  })

  it('rejects malformed input without throwing', async () => {
    assert.equal(await handleSidecarLine('   '), null)

    const invalidJson = await handleSidecarLine('{')
    assert.ok(invalidJson !== null)
    assert.match(JSON.parse(invalidJson).error.message, /Invalid JSON/)

    const unknownShape = await handleSidecarLine('{"id":"nope"}')
    assert.ok(unknownShape !== null)
    assert.match(
      JSON.parse(unknownShape).error.message,
      /Invalid sidecar request/
    )
  })
})
