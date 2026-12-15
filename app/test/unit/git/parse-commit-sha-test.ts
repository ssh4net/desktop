import { describe, it } from 'node:test'
import assert from 'node:assert'

import { parseCommitSHA } from '../../../src/lib/git/core'

function result(stdout: string) {
  return { stdout, stderr: '', exitCode: 0 } as Parameters<
    typeof parseCommitSHA
  >[0]
}

describe('parseCommitSHA', () => {
  it('reads the SHA from a normal commit', () => {
    assert.equal(
      parseCommitSHA(result('[main 1a2b3c4] Add a file\n')),
      '1a2b3c4'
    )
  })

  it('reads the SHA from the first commit in a repository', () => {
    assert.equal(
      parseCommitSHA(result('[main (root-commit) 1a2b3c4] Initial commit\n')),
      '1a2b3c4'
    )
  })

  it('reads the SHA from a detached HEAD', () => {
    assert.equal(
      parseCommitSHA(result('[detached HEAD 1a2b3c4] Fix the thing\n')),
      '1a2b3c4'
    )
  })

  it('ignores a subject that contains a bracket', () => {
    assert.equal(
      parseCommitSHA(result('[main 1a2b3c4] Handle [wip] input\n')),
      '1a2b3c4'
    )
  })
})
