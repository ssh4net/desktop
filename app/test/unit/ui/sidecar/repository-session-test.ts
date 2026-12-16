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
      files: [{ path: 'a.txt' }, { path: 'b.txt' }],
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
    const sha = await session.commit('  Add a file  ', '  A longer body  ')

    assert.equal(sha, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef')
    const commit = client.calls.find(
      call => call.method === 'repository.commit'
    )
    assert.deepEqual(commit?.params, {
      path: '/repo',
      message: 'Add a file\n\nA longer body',
      files: [{ path: 'a.txt' }],
    })
    assert.equal(session.getState().lastCommit, sha)
    assert.equal(session.getState().status?.files.length, 0)
  })

  it('refuses an empty commit message without calling the backend', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.status', status(['a.txt']))
    const session = new RepositorySession(client, '/repo')

    await session.refresh()
    const sha = await session.commit('   ', 'A body with no summary')

    assert.equal(sha, null)
    assert.equal(
      client.calls.filter(call => call.method === 'repository.commit').length,
      0
    )
    assert.equal(session.getState().error, 'Enter a commit summary')
  })

  it('loads the history and selects the newest commit', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.history', {
      commits: [
        {
          sha: 'bbbb',
          shortSha: 'bbb',
          summary: 'Second commit',
          body: '',
          author: 'Ada',
          date: '2026-01-02T00:00:00.000Z',
        },
        {
          sha: 'aaaa',
          shortSha: 'aaa',
          summary: 'First commit',
          body: 'Details',
          author: 'Grace',
          date: '2026-01-01T00:00:00.000Z',
        },
      ],
    })
    const session = new RepositorySession(client, '/repo')

    await session.showHistory()

    assert.equal(session.getState().view, 'history')
    assert.deepEqual(
      client.calls.map(call => call.method),
      ['repository.history']
    )
    assert.equal(session.getState().history?.length, 2)
    assert.equal(session.getState().selectedCommit, 'bbbb')

    session.selectCommit('aaaa')
    assert.equal(session.getState().selectedCommit, 'aaaa')

    session.showChanges()
    assert.equal(session.getState().view, 'changes')
  })

  it('reloads the history through refresh while it is showing', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.history', { commits: [] })
    const session = new RepositorySession(client, '/repo')

    await session.showHistory()
    await session.refresh()

    assert.deepEqual(
      client.calls.map(call => call.method),
      ['repository.history', 'repository.history']
    )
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

  it('opens a diff with every changed line selected', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.diff', fileDiff())
    const session = new RepositorySession(client, '/repo')

    await session.openFile('a.txt')

    assert.equal(session.getState().diff?.path, 'a.txt')
    assert.deepEqual(
      Array.from(session.getState().selectedLines).sort(),
      [3, 4]
    )
  })

  it('toggles a line and ignores context lines', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.diff', fileDiff())
    const session = new RepositorySession(client, '/repo')

    await session.openFile('a.txt')
    session.toggleLine(3)
    assert.deepEqual(Array.from(session.getState().selectedLines), [4])

    session.toggleLine(1)
    assert.deepEqual(Array.from(session.getState().selectedLines), [4])

    session.toggleLine(4)
    assert.deepEqual(Array.from(session.getState().selectedLines), [])
  })

  it('stages only the selected lines and reloads the diff', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.diff', fileDiff())
    client.responses.set('repository.stage', status(['a.txt']))
    const session = new RepositorySession(client, '/repo')

    await session.openFile('a.txt')
    session.toggleLine(3)
    await session.stageSelected()

    const stage = client.calls.find(call => call.method === 'repository.stage')
    assert.deepEqual(stage?.params, {
      path: '/repo',
      files: [{ path: 'a.txt', lines: [4] }],
    })
    assert.equal(client.calls.at(-1)?.method, 'repository.diff')
    assert.deepEqual(
      Array.from(session.getState().selectedLines).sort(),
      [3, 4]
    )
  })

  it('closes the diff when the file has no changes left', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.diff', fileDiff())
    client.responses.set('repository.discard', status([]))
    const session = new RepositorySession(client, '/repo')

    await session.openFile('a.txt')
    await session.discardSelected()

    const discard = client.calls.find(
      call => call.method === 'repository.discard'
    )
    assert.deepEqual(discard?.params, {
      path: '/repo',
      files: [{ path: 'a.txt', lines: [3, 4] }],
    })
    assert.equal(session.getState().diff, null)
    assert.equal(session.getState().status?.files.length, 0)
  })

  it('refuses to stage lines when none are selected', async () => {
    const client = new FakeRequester()
    client.responses.set('repository.diff', fileDiff())
    const session = new RepositorySession(client, '/repo')

    await session.openFile('a.txt')
    session.selectNoLines()
    await session.stageSelected()

    assert.equal(
      client.calls.filter(call => call.method === 'repository.stage').length,
      0
    )
    assert.equal(session.getState().error, 'Select at least one line')
  })
})

function fileDiff() {
  return {
    path: 'a.txt',
    kind: 'text' as const,
    lines: [
      { number: 1, kind: 'Context' as const, text: 'same', includeable: false },
      {
        number: 2,
        kind: 'Hunk' as const,
        text: '@@ -1,2 +1,2 @@',
        includeable: false,
      },
      { number: 3, kind: 'Delete' as const, text: 'old', includeable: true },
      { number: 4, kind: 'Add' as const, text: 'new', includeable: true },
    ],
  }
}
