import { rm } from 'fs/promises'
import { join } from 'path'
import { withLocalGitEnvironment } from '../lib/git/execution-environment'
import { Repository } from '../models/repository'
import { AppFileStatusKind, WorkingDirectoryFileChange } from '../models/status'
import { createCommit } from '../lib/git/commit'
import { git } from '../lib/git/core'
import { getStatus, IStatusResult } from '../lib/git/status'
import { stageFiles } from '../lib/git/update-index'
import { checkoutIndex } from '../lib/git/checkout-index'
import { GitResetMode, resetPaths } from '../lib/git/reset'
import { discardChangesFromSelection } from '../lib/git/apply'
import { getWorkingDirectoryDiff } from '../lib/git/diff'
import { getCommits } from '../lib/git/log'
import {
  DiffSelection,
  DiffSelectionType,
  DiffType,
  IDiff,
  ILargeTextDiff,
  ITextDiff,
} from '../models/diff'
import { DiffLineType } from '../models/diff/diff-line'
import type {
  DiffLineKind,
  IDiffLine,
  ICommitResult,
  IFileChange,
  IFileDiff,
  IFileSelection,
  IRepositoryHistory,
  IRepositoryInfo,
  IRepositoryStatus,
} from './protocol'

/** A file plus the diff its selection was computed from, when partial. */
interface IPreparedFile {
  readonly change: WorkingDirectoryFileChange
  readonly diff?: ITextDiff | ILargeTextDiff
}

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

async function readFileChange(
  repository: Repository,
  path: string
): Promise<WorkingDirectoryFileChange> {
  const status = await getStatus(repository, true, true)
  const change = status.workingDirectory.files.find(file => file.path === path)

  if (change === undefined) {
    throw new Error(`No changed file at ${path}`)
  }

  return change
}

function assertTextDiff(
  diff: IDiff,
  path: string
): asserts diff is ITextDiff | ILargeTextDiff {
  if (diff.kind !== DiffType.Text && diff.kind !== DiffType.LargeText) {
    throw new Error(`Can't work with lines of ${path}: it is not a text diff`)
  }
}

/**
 * Turn the requested line numbers into a selection over a file's diff.
 *
 * Line numbers match the ones `repository.diff` reports, which are the ones the
 * existing staging machinery uses. Lines that are not part of a change (context)
 * are ignored.
 */
function selectionFromLines(
  diff: ITextDiff | ILargeTextDiff,
  lines: ReadonlyArray<number>
): DiffSelection {
  const selectable = new Set<number>()

  for (const hunk of diff.hunks) {
    hunk.lines.forEach((line, index) => {
      if (line.isIncludeableLine()) {
        selectable.add(hunk.unifiedDiffStart + index)
      }
    })
  }

  const wanted = lines
    .filter(line => selectable.has(line))
    .sort((a, b) => a - b)

  let selection = DiffSelection.fromInitialSelection(
    DiffSelectionType.None
  ).withSelectableLines(selectable)

  for (const run of contiguousRuns(wanted)) {
    selection = selection.withRangeSelection(run.from, run.length, true)
  }

  return selection
}

function contiguousRuns(lines: ReadonlyArray<number>): ReadonlyArray<{
  readonly from: number
  readonly length: number
}> {
  const runs: Array<{ from: number; length: number }> = []

  for (const line of lines) {
    const last = runs.at(-1)

    if (last !== undefined && last.from + last.length === line) {
      last.length++
    } else {
      runs.push({ from: line, length: 1 })
    }
  }

  return runs
}

/**
 * Resolve the requested files against the current status, loading a diff for
 * the partial ones.
 */
async function prepareFiles(
  repository: Repository,
  requested: ReadonlyArray<IFileSelection>
): Promise<ReadonlyArray<IPreparedFile>> {
  const status = await getStatus(repository, true, true)
  const prepared: Array<IPreparedFile> = []

  for (const selection of requested) {
    const change = status.workingDirectory.files.find(
      file => file.path === selection.path
    )

    if (change === undefined) {
      throw new Error(`No changed file at ${selection.path}`)
    }

    if (selection.lines === undefined) {
      prepared.push({ change: change.withIncludeAll(true) })
      continue
    }

    const diff = await getWorkingDirectoryDiff(repository, change)
    assertTextDiff(diff, change.path)

    const fileSelection = selectionFromLines(diff, selection.lines)
    if (fileSelection.getSelectionType() === DiffSelectionType.None) {
      continue
    }

    prepared.push({ change: change.withSelection(fileSelection), diff })
  }

  return prepared
}

function certifiedDiffs(
  prepared: ReadonlyArray<IPreparedFile>
): ReadonlyMap<string, ITextDiff | ILargeTextDiff> {
  return new Map(
    prepared.flatMap(file =>
      file.diff === undefined ? [] : [[file.change.id, file.diff] as const]
    )
  )
}

function diffLineKind(type: DiffLineType): DiffLineKind {
  switch (type) {
    case DiffLineType.Add:
      return 'Add'
    case DiffLineType.Delete:
      return 'Delete'
    case DiffLineType.Context:
      return 'Context'
    case DiffLineType.Hunk:
      return 'Hunk'
  }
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

/** Read the repository's commit history, newest first. */
export async function getRepositoryHistory(
  path: string,
  limit: number = 50
): Promise<IRepositoryHistory> {
  const repository = toRepository(path)

  return locally(async () => {
    const commits = await getCommits(repository, undefined, limit)

    return {
      commits: commits.map(commit => ({
        sha: commit.sha,
        shortSha: commit.shortSha,
        summary: commit.summary,
        body: commit.bodyNoCoAuthors.trim(),
        author: commit.author.name,
        date: commit.author.date.toISOString(),
      })),
    }
  })
}

/** Read one file's diff so its changed lines can be selected individually. */
export async function getFileDiff(
  path: string,
  file: string
): Promise<IFileDiff> {
  const repository = toRepository(path)

  return locally(async () => {
    const change = await readFileChange(repository, file)
    const diff = await getWorkingDirectoryDiff(repository, change)

    switch (diff.kind) {
      case DiffType.Text:
      case DiffType.LargeText:
        return {
          path: file,
          kind: diff.kind === DiffType.Text ? 'text' : 'large',
          lines: diff.hunks.flatMap(hunk =>
            hunk.lines.map(
              (line, index): IDiffLine => ({
                number: hunk.unifiedDiffStart + index,
                kind: diffLineKind(line.type),
                text: line.content,
                includeable: line.isIncludeableLine(),
              })
            )
          ),
        }
      case DiffType.Binary:
        return { path: file, kind: 'binary', lines: [] }
      case DiffType.Image:
        return { path: file, kind: 'image', lines: [] }
      case DiffType.Submodule:
        return { path: file, kind: 'submodule', lines: [] }
      case DiffType.Unrenderable:
        return { path: file, kind: 'unrenderable', lines: [] }
    }
  })
}

/**
 * Stage the given files, or only the listed lines of them.
 *
 * Selecting no lines of a file leaves it out.
 */
export async function stageRepositoryFiles(
  path: string,
  files: ReadonlyArray<IFileSelection>
): Promise<IRepositoryStatus> {
  const repository = toRepository(path)

  return locally(async () => {
    const prepared = await prepareFiles(repository, files)

    if (prepared.length === 0) {
      throw new Error('No changed lines to stage')
    }

    await stageFiles(
      repository,
      prepared.map(file => file.change),
      certifiedDiffs(prepared)
    )

    return readStatus(repository)
  })
}

/** Discard the given files, or only the listed lines of them. */
export async function discardRepositoryFiles(
  path: string,
  files: ReadonlyArray<IFileSelection>
): Promise<IRepositoryStatus> {
  const repository = toRepository(path)

  return locally(async () => {
    for (const selection of files) {
      if (selection.lines === undefined) {
        await discardWholeFile(
          repository,
          await readFileChange(repository, selection.path)
        )
        continue
      }

      const change = await readFileChange(repository, selection.path)
      const diff = await getWorkingDirectoryDiff(repository, change)
      assertTextDiff(diff, change.path)

      if (diff.kind !== DiffType.Text) {
        throw new Error(
          `Can't discard lines of ${change.path}: the diff is too large`
        )
      }

      const fileSelection = selectionFromLines(diff, selection.lines)
      if (fileSelection.getSelectionType() === DiffSelectionType.None) {
        continue
      }

      await discardChangesFromSelection(
        repository,
        change.path,
        diff,
        fileSelection
      )
    }

    return readStatus(repository)
  })
}

/**
 * Restore a file from the index, or delete it when Git does not know it.
 *
 * Untracked files have no version to restore, so discarding one removes it.
 */
async function discardWholeFile(
  repository: Repository,
  change: WorkingDirectoryFileChange
): Promise<void> {
  if (change.status.kind === AppFileStatusKind.Untracked) {
    await rm(join(repository.path, change.path), {
      recursive: true,
      force: true,
    })
    return
  }

  const paths = [change.path]
  if ('oldPath' in change.status) {
    paths.push(change.status.oldPath)
  }

  await resetPaths(repository, GitResetMode.Mixed, 'HEAD', paths)
  await checkoutIndex(repository, paths)
}

/** Create a commit containing the given files, or the listed lines of them. */
export async function commitRepository(
  path: string,
  message: string,
  files: ReadonlyArray<IFileSelection>
): Promise<ICommitResult> {
  const repository = toRepository(path)

  return locally(async () => {
    const prepared = await prepareFiles(repository, files)

    if (prepared.length === 0) {
      throw new Error('No changed lines to commit')
    }

    await createCommit(
      repository,
      message,
      prepared.map(file => file.change),
      {
        useHookProxy: false,
        certifiedPartialDiffs: certifiedDiffs(prepared),
      }
    )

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
