import { describe, it } from 'node:test'
import assert from 'node:assert'

import {
  IRepositorySessionState,
  ISidecarRequester,
  RepositorySession,
} from '../../../../src/ui/sidecar/repository-session'
import { DiffSelectionType } from '../../../../src/models/diff/diff-selection'
import type {
  IRepositoryStatus,
  ISidecarMethodResults,
  SidecarMethod,
  SidecarParams,
} from '../../../../src/sidecar/protocol'

function status(
  files: ReadonlyArray<string>,
  overrides: Partial<IRepositoryStatus> = {}
): IRepositoryStatus {
  return {
    branch: 'main',
    upstreamBranch: null,
    head: 'abc1234',
    files: files.map(path => ({
      path,
      kind: 'Modified',
      selection: DiffSelectionType.None,
    })),
    ...overrides,
  }
}

class FakeRequester implements ISidecarRequester {
  public readonly calls: Array<{ method: string; params: unknown }> = []
  public readonly responses = new Map<string, unknown>()
  public readonly failures = new Map<string, Error>()
  /** When set, requests wait for it, so a test can observe an in-flight call. */
  public gate: Promise<void> | null = null

  public async request<M extends SidecarMethod>(
    method: M,
    params: SidecarParams<M>
  ): Promise<ISidecarMethodResults[M]> {
    this.calls.push({ method, params })

    if (this.gate !== null) {
      await this.gate
    }

    const failure = this.failures.get(method)
    if (failure !== undefined) {
      throw failure
    }

    return this.responses.get(method) as ISidecarMethodResults[M]
  }
}

function recordStates(session: RepositorySession) {
  const states: Array<IRepositorySessionState> = []
  session.onDidUpdate(state => states.push(state))

  return states
}

describe('RepositorySession', () => {
  it('loads the repository status', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.status', status(['a.txt', 'b.txt']))
    const session = new RepositorySession(client, '/repo')
    const states = recordStates(session)

    await session.refresh()

    assert.deepEqual(
      client.calls.map(call => call.method),
      ['repository.status']
    )
    assert.deepEqual(
      session.getState().status?.files.map(f => f.path),
      ['a.txt', 'b.txt']
    )
    assert.equal(session.getState().busy, false)
    assert.equal(states.at(-1)?.status?.files.length, 2)
  })

  it('stages every changed file', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.status', status(['a.txt', 'b.txt']))
    client.responses.set('repository.stage', status([]))
    const session = new RepositorySession(client, '/repo')

    await session.refresh()
    await session.stageAll()

    const stage = client.calls.find(call => call.method === 'repository.stage')
    assert.deepEqual(stage?.params, {
      path: '/repo',
      files: ['a.txt', 'b.txt'],
    })
    assert.equal(session.getState().status?.files.length, 0)
  })

  it('does not stage when nothing changed', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.status', status([]))
    const session = new RepositorySession(client, '/repo')

    await session.refresh()
    await session.stageAll()

    assert.equal(
      client.calls.filter(call => call.method === 'repository.stage').length,
      0
    )
    assert.equal(
      session.getState().error,
      'There are no changed files to stage'
    )
  })

  it('commits the changed files and reports the SHA', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.status', status(['a.txt']))
    client.responses.set('repository.commit', {
      sha: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
      status: status([]),
    })
    const session = new RepositorySession(client, '/repo')

    await session.refresh()
    const sha = await session.commit('  Add a file  ')

    assert.equal(sha, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef')
    const commit = client.calls.find(
      call => call.method === 'repository.commit'
    )
    assert.deepEqual(commit?.params, {
      path: '/repo',
      message: 'Add a file',
      files: ['a.txt'],
    })
    assert.equal(session.getState().lastCommit, sha)
    assert.equal(session.getState().status?.files.length, 0)
  })

  it('refuses an empty commit message without calling the backend', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.status', status(['a.txt']))
    const session = new RepositorySession(client, '/repo')

    await session.refresh()
    const sha = await session.commit('   ')

    assert.equal(sha, null)
    assert.equal(
      client.calls.filter(call => call.method === 'repository.commit').length,
      0
    )
    assert.equal(session.getState().error, 'Enter a commit message')
  })

  it('reports a backend failure and clears busy', async () => {
    const client = new FakeRequester()
    client.failures.set('repository.status', new Error('Not a Git repository'))
    const session = new RepositorySession(client, '/repo')

    await session.refresh()

    assert.equal(session.getState().error, 'Not a Git repository')
    assert.equal(session.getState().busy, false)
  })

  it('stays busy until the last request settles', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.status', status([]))

    let release = () => {}
    client.gate = new Promise<void>(resolve => (release = resolve))

    const session = new RepositorySession(client, '/repo')
    const first = session.refresh()
    const second = session.refresh()

    assert.equal(session.getState().busy, true)

    release()
    await Promise.all([first, second])

    assert.equal(session.getState().busy, false)
  })
})
