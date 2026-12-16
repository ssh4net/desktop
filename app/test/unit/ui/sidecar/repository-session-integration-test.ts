import { describe, it } from 'node:test'
import assert from 'node:assert'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { SidecarClient } from '../../../../src/sidecar/client'
import { spawnSidecar } from '../../../../src/sidecar/stdio-connection'
import { RepositorySession } from '../../../../src/ui/sidecar/repository-session'
import { setupEmptyRepository } from '../../../helpers/repositories'

const entryPoint = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'src',
  'sidecar',
  'main.ts'
)

describe('RepositorySession over a sidecar process', () => {
  it('loads, stages, and commits through the backend boundary', async t => {
    const repository = await setupEmptyRepository(t)
    const connection = spawnSidecar(
      process.execPath,
      ['--import', 'tsx', entryPoint],
      { cwd: join(__dirname, '..', '..', '..', '..', '..') }
    )
    const client = new SidecarClient(connection)
    const session = new RepositorySession(client, repository.path)

    t.after(() => {
      client.dispose()
      connection.dispose()
    })

    await writeFile(join(repository.path, 'hello.txt'), 'hello\n')

    await session.refresh()
    assert.equal(session.getState().error, null)
    assert.deepEqual(
      session.getState().status?.files.map(file => file.path),
      ['hello.txt']
    )

    await session.stageAll()
    assert.equal(session.getState().status?.files[0].selection, 'All')

    const sha = await session.commit('Add hello', 'A longer description')

    assert.ok(sha !== null)
    assert.match(sha, /^[0-9a-f]{40}$/)
    assert.equal(session.getState().lastCommit, sha)
    assert.equal(session.getState().status?.files.length, 0)
    assert.equal(session.getState().status?.head, sha)

    await session.showHistory()

    const history = session.getState().history
    assert.ok(history !== null)
    assert.equal(history.length, 1)
    assert.equal(history[0].sha, sha)
    assert.equal(history[0].summary, 'Add hello')
    assert.equal(history[0].body, 'A longer description')
    assert.equal(session.getState().selectedCommit, sha)
  })
})
