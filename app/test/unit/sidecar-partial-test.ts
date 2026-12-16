import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { exec } from 'dugite'

import { handleSidecarRequest } from '../../src/sidecar/server'
import type {
  IFileDiff,
  IRepositoryStatus,
  SidecarRequest,
  SidecarResponse,
} from '../../src/sidecar/protocol'
import { setupEmptyRepository } from '../helpers/repositories'
import type { Repository } from '../../src/models/repository'

let nextId = 1

async function request(
  request: Omit<SidecarRequest, 'id'>
): Promise<SidecarResponse> {
  return handleSidecarRequest({ ...request, id: nextId++ } as SidecarRequest)
}

async function result<M extends Omit<SidecarRequest, 'id'>['method']>(
  request: Omit<SidecarRequest, 'id'> & { method: M }
): Promise<unknown> {
  const response = await handleSidecarRequest({
    ...request,
    id: nextId++,
  } as SidecarRequest)

  assert.ok(
    'result' in response,
    `expected ${request.method} to succeed: ${JSON.stringify(response)}`
  )

  return response.result
}

/** A repository with one committed file so changes have a diff. */
async function setupTrackedRepository(
  t: Parameters<typeof setupEmptyRepository>[0]
) {
  const repository = await setupEmptyRepository(t)
  await writeFile(join(repository.path, 'file.txt'), 'one\ntwo\nthree\n')
  await exec(['add', '.'], repository.path)
  await exec(['commit', '-m', 'Initial'], repository.path)

  return repository
}

async function status(repository: Repository): Promise<IRepositoryStatus> {
  return (await result({
    method: 'repository.status',
    params: { path: repository.path },
  })) as IRepositoryStatus
}

async function diff(repository: Repository, file = 'file.txt') {
  return (await result({
    method: 'repository.diff',
    params: { path: repository.path, file },
  })) as IFileDiff
}

async function headContents(repository: Repository, file = 'file.txt') {
  const { stdout } = await exec(['show', `HEAD:${file}`], repository.path)
  return stdout
}

async function workingContents(repository: Repository, file = 'file.txt') {
  return readFile(join(repository.path, file), 'utf8')
}

async function indexContents(repository: Repository, file = 'file.txt') {
  const { stdout } = await exec(['show', `:${file}`], repository.path)
  return stdout
}

/**
 * The delete and add lines that together replace one line.
 *
 * Selecting only the addition would keep the old line as well, so a replacement
 * is the pair.
 */
function replacementPair(file: IFileDiff): ReadonlyArray<number> {
  const changed = file.lines.filter(line => line.includeable)
  const addIndex = changed.findIndex(line => line.kind === 'Add')
  const add = changed[addIndex]
  const remove = changed[addIndex - 1]

  assert.ok(add !== undefined, 'expected an added line')
  assert.equal(remove?.kind, 'Delete')

  return [remove.number, add.number]
}

describe('sidecar partial staging', () => {
  it('describes a file diff with selectable lines', async t => {
    const repository = await setupTrackedRepository(t)
    await writeFile(
      join(repository.path, 'file.txt'),
      'one\nTWO\nthree\nFOUR\n'
    )

    const file = await diff(repository)
    assert.equal(file.kind, 'text')

    const added = file.lines.filter(line => line.kind === 'Add')
    assert.deepEqual(
      added.map(line => line.text),
      ['TWO', 'FOUR']
    )
    assert.ok(added.every(line => line.includeable))
    assert.ok(
      file.lines
        .filter(line => line.kind === 'Context')
        .every(line => !line.includeable)
    )
  })

  it('stages and commits only the selected lines', async t => {
    const repository = await setupTrackedRepository(t)
    await writeFile(
      join(repository.path, 'file.txt'),
      'one\nTWO\nthree\nFOUR\n'
    )

    const file = await diff(repository)
    const pair = replacementPair(file)

    await result({
      method: 'repository.stage',
      params: {
        path: repository.path,
        files: [{ path: 'file.txt', lines: pair }],
      },
    })

    assert.equal(await indexContents(repository), 'one\nTWO\nthree\n')

    const committed = (await result({
      method: 'repository.commit',
      params: {
        path: repository.path,
        message: 'Stage one change',
        files: [{ path: 'file.txt', lines: pair }],
      },
    })) as { sha: string }

    assert.match(committed.sha, /^[0-9a-f]{40}$/)

    assert.equal(await headContents(repository), 'one\nTWO\nthree\n')
    assert.equal(await workingContents(repository), 'one\nTWO\nthree\nFOUR\n')

    const remaining = await status(repository)
    assert.equal(remaining.files.length, 1)
    assert.equal(remaining.files[0].path, 'file.txt')
  })

  it('stages a single added line on its own', async t => {
    const repository = await setupTrackedRepository(t)
    await writeFile(
      join(repository.path, 'file.txt'),
      'one\nTWO\nthree\nFOUR\n'
    )

    const file = await diff(repository)
    const added = file.lines.filter(line => line.kind === 'Add')
    const lastAdd = added[added.length - 1]

    await result({
      method: 'repository.commit',
      params: {
        path: repository.path,
        message: 'Add one line',
        files: [{ path: 'file.txt', lines: [lastAdd.number] }],
      },
    })

    assert.equal(await headContents(repository), 'one\ntwo\nthree\nFOUR\n')
    assert.equal(await workingContents(repository), 'one\nTWO\nthree\nFOUR\n')
  })

  it('refuses to stage when no changed line is selected', async t => {
    const repository = await setupTrackedRepository(t)
    await writeFile(join(repository.path, 'file.txt'), 'one\nTWO\nthree\n')

    const response = await request({
      method: 'repository.stage',
      params: {
        path: repository.path,
        files: [{ path: 'file.txt', lines: [] }],
      },
    })

    assert.ok('error' in response)
    assert.match(response.error.message, /No changed lines to stage/)
  })
})

describe('sidecar discard', () => {
  it('restores a modified file', async t => {
    const repository = await setupTrackedRepository(t)
    await writeFile(join(repository.path, 'file.txt'), 'one\nTWO\nthree\n')

    const discarded = (await result({
      method: 'repository.discard',
      params: { path: repository.path, files: [{ path: 'file.txt' }] },
    })) as IRepositoryStatus

    assert.equal(discarded.files.length, 0)
    assert.equal(await workingContents(repository), 'one\ntwo\nthree\n')
  })

  it('reverts a selected replacement and leaves the rest', async t => {
    const repository = await setupTrackedRepository(t)
    await writeFile(
      join(repository.path, 'file.txt'),
      'one\nTWO\nthree\nFOUR\n'
    )

    const pair = replacementPair(await diff(repository))

    await result({
      method: 'repository.discard',
      params: {
        path: repository.path,
        files: [{ path: 'file.txt', lines: pair }],
      },
    })

    assert.equal(await workingContents(repository), 'one\ntwo\nthree\nFOUR\n')
  })

  it('removes an untracked file', async t => {
    const repository = await setupTrackedRepository(t)
    await writeFile(join(repository.path, 'new.txt'), 'untracked\n')

    const discarded = (await result({
      method: 'repository.discard',
      params: { path: repository.path, files: [{ path: 'new.txt' }] },
    })) as IRepositoryStatus

    assert.equal(discarded.files.length, 0)
    await assert.rejects(readFile(join(repository.path, 'new.txt')))
  })

  it('reports an unknown file', async t => {
    const repository = await setupTrackedRepository(t)

    const response = await request({
      method: 'repository.diff',
      params: { path: repository.path, file: 'missing.txt' },
    })

    assert.ok('error' in response)
    assert.match(response.error.message, /No changed file at missing.txt/)
  })
})
