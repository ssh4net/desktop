import { describe, it } from 'node:test'
import assert from 'node:assert'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { SidecarClient, SidecarError } from '../../src/sidecar/client'
import { spawnSidecar } from '../../src/sidecar/stdio-connection'
import { setupEmptyRepository } from '../helpers/repositories'
import { createTempDirectory } from '../helpers/temp'

const entryPoint = join(__dirname, '..', '..', 'src', 'sidecar', 'main.ts')

function connect() {
  return spawnSidecar(process.execPath, ['--import', 'tsx', entryPoint], {
    cwd: join(__dirname, '..', '..', '..'),
  })
}

describe('sidecar client', () => {
  it('round-trips repository operations through a process', async t => {
    const repository = await setupEmptyRepository(t)
    const connection = connect()
    const client = new SidecarClient(connection)

    t.after(() => {
      client.dispose()
      connection.dispose()
    })

    await writeFile(join(repository.path, 'hello.txt'), 'hello\n')

    const opened = await client.request('repository.open', {
      path: repository.path,
    })
    assert.equal(opened.status.files.length, 1)
    assert.equal(opened.status.files[0].path, 'hello.txt')

    const staged = await client.request('repository.stage', {
      path: repository.path,
      files: [{ path: 'hello.txt' }],
    })
    assert.equal(staged.files[0].selection, 'All')

    const committed = await client.request('repository.commit', {
      path: repository.path,
      message: 'Add hello',
      files: [{ path: 'hello.txt' }],
    })
    assert.match(committed.sha, /^[0-9a-f]{40}$/)
    assert.equal(committed.status.files.length, 0)
  })

  it('rejects with the sidecar error message', async t => {
    const directory = await createTempDirectory(t)
    const connection = connect()
    const client = new SidecarClient(connection)

    t.after(() => {
      client.dispose()
      connection.dispose()
    })

    await assert.rejects(
      client.request('repository.status', { path: directory }),
      (error: unknown) => {
        assert.ok(error instanceof SidecarError)
        assert.ok(error.message.length > 0)
        return true
      }
    )
  })
})
