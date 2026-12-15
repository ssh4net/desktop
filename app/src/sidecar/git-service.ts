import { withLocalGitEnvironment } from '../lib/git/execution-environment'
import { Repository } from '../models/repository'
import { WorkingDirectoryFileChange } from '../models/status'
import { createCommit } from '../lib/git/commit'
import { git } from '../lib/git/core'
import { getStatus, IStatusResult } from '../lib/git/status'
import { stageFiles } from '../lib/git/update-index'
import type {
  ICommitResult,
  IFileChange,
  IRepositoryInfo,
  IRepositoryStatus,
} from './protocol'

/**
 * Run a Git operation with local-only semantics.
 *
 * The sidecar has no credential store, hook proxy, or account state. Using the
 * local environment keeps Git from provisioning those application services and
 * lets the repository's own hooks and Git configuration apply directly. It also
 * means a request can never trigger a keychain prompt.
 */
function locally<T>(operation: () => Promise<T>): Promise<T> {
  return withLocalGitEnvironment({}, operation)
}

/**
 * Minimal repository identity for the sidecar.
 *
 * The renderer-facing `Repository` carries GitHub-specific metadata that the
 * sidecar does not need for local Git operations yet.
 */
function toRepository(path: string): Repository {
  return new Repository(path, -1, null, false)
}

function toFileChange(file: WorkingDirectoryFileChange): IFileChange {
  return {
    path: file.path,
    kind: file.status.kind,
    oldPath: 'oldPath' in file.status ? file.status.oldPath : undefined,
    selection: file.selection.getSelectionType(),
  }
}

function toRepositoryStatus(status: IStatusResult): IRepositoryStatus {
  return {
    branch: status.currentBranch ?? null,
    upstreamBranch: status.currentUpstreamBranch ?? null,
    head: status.currentTip ?? null,
    files: status.workingDirectory.files.map(toFileChange),
  }
}

async function readStatus(repository: Repository): Promise<IRepositoryStatus> {
  return toRepositoryStatus(await getStatus(repository, true, true))
}

/**
 * Open a repository and return its current status.
 *
 * Throws if `path` is not a Git repository.
 */
export async function openRepository(path: string): Promise<IRepositoryInfo> {
  const repository = toRepository(path)

  return locally(async () => ({
    path,
    status: await readStatus(repository),
  }))
}

/** Read the current status of an already opened repository. */
export async function getRepositoryStatus(
  path: string
): Promise<IRepositoryStatus> {
  return locally(() => readStatus(toRepository(path)))
}

/**
 * Stage the given paths in full.
 *
 * Partial staging is intentionally unsupported in this first slice; the
 * existing diff-selection machinery will be added when the UI is ported.
 */
export async function stageRepositoryFiles(
  path: string,
  files: ReadonlyArray<string>
): Promise<IRepositoryStatus> {
  const repository = toRepository(path)

  return locally(async () => {
    const changes = selectFiles(await getStatus(repository, true, true), files)

    if (changes.length === 0) {
      throw new Error('No matching changed files to stage')
    }

    await stageFiles(repository, changes)

    return readStatus(repository)
  })
}

/** Create a commit containing the given paths. */
export async function commitRepository(
  path: string,
  message: string,
  files: ReadonlyArray<string>
): Promise<ICommitResult> {
  const repository = toRepository(path)

  return locally(async () => {
    const changes = selectFiles(await getStatus(repository, true, true), files)

    if (changes.length === 0) {
      throw new Error('No matching changed files to commit')
    }

    await createCommit(repository, message, changes, { useHookProxy: false })

    // `createCommit` reports the abbreviated SHA git prints on success. The
    // sidecar's callers need a stable identifier, so read the commit it made.
    const head = await git(
      ['rev-parse', 'HEAD'],
      repository.path,
      'commitRepository'
    )

    return { sha: head.stdout.trim(), status: await readStatus(repository) }
  })
}

function selectFiles(
  status: IStatusResult,
  files: ReadonlyArray<string>
): ReadonlyArray<WorkingDirectoryFileChange> {
  const wanted = new Set(files)

  return status.workingDirectory.files
    .filter(file => wanted.has(file.path))
    .map(file => file.withIncludeAll(true))
}
