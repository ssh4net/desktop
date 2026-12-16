import { DiffSelectionType } from '../models/diff/diff-selection'

/**
 * One changed file as seen by the sidecar. This is a deliberately small,
 * serializable projection of `WorkingDirectoryFileChange`; it is the shape the
 * renderer will eventually render from.
 */
export interface IFileChange {
  readonly path: string
  readonly kind: string
  readonly oldPath?: string
  readonly selection: DiffSelectionType
}

/**
 * A file to act on, optionally limited to some of its changed lines.
 *
 * `lines` are 1-based line numbers in the file's diff, as returned by
 * `repository.diff`. Omitting them means every changed line in the file.
 */
export interface IFileSelection {
  readonly path: string
  readonly lines?: ReadonlyArray<number>
}

/** What a line in a file's diff represents. */
export type DiffLineKind = 'Add' | 'Delete' | 'Context' | 'Hunk'

/** One line of a file's diff. */
export interface IDiffLine {
  /** 1-based line number in the diff, used to select lines. */
  readonly number: number
  readonly kind: DiffLineKind
  readonly text: string
  /** Whether this line can be staged or discarded on its own. */
  readonly includeable: boolean
}

/** A file's diff, in the form the renderer consumes. */
export interface IFileDiff {
  readonly path: string
  readonly kind:
    | 'text'
    | 'large'
    | 'binary'
    | 'image'
    | 'submodule'
    | 'unrenderable'
  readonly lines: ReadonlyArray<IDiffLine>
}

/** Serializable status of a repository working directory. */
export interface IRepositoryStatus {
  readonly branch: string | null
  readonly upstreamBranch: string | null
  readonly head: string | null
  readonly files: ReadonlyArray<IFileChange>
}

/** One commit as the history list needs it. */
export interface ICommitSummary {
  readonly sha: string
  readonly shortSha: string
  /** First line of the commit message. */
  readonly summary: string
  /** The rest of the commit message, without the summary line. */
  readonly body: string
  readonly author: string
  /** Author date, ISO 8601. */
  readonly date: string
}

/** A page of a repository's commit history. */
export interface IRepositoryHistory {
  readonly commits: ReadonlyArray<ICommitSummary>
}

/** Result of opening a repository. */
export interface IRepositoryInfo {
  readonly path: string
  readonly status: IRepositoryStatus
}

/** Result of creating a commit. */
export interface ICommitResult {
  readonly sha: string
  readonly status: IRepositoryStatus
}

/** Requests accepted by the sidecar. */
export type SidecarRequest =
  | {
      readonly id: number
      readonly method: 'repository.open'
      readonly params: { readonly path: string }
    }
  | {
      readonly id: number
      readonly method: 'repository.status'
      readonly params: { readonly path: string }
    }
  | {
      readonly id: number
      readonly method: 'repository.history'
      readonly params: {
        readonly path: string
        /** Maximum number of commits to return. */
        readonly limit?: number
      }
    }
  | {
      readonly id: number
      readonly method: 'repository.diff'
      readonly params: {
        readonly path: string
        readonly file: string
      }
    }
  | {
      readonly id: number
      readonly method: 'repository.stage'
      readonly params: {
        readonly path: string
        readonly files: ReadonlyArray<IFileSelection>
      }
    }
  | {
      readonly id: number
      readonly method: 'repository.discard'
      readonly params: {
        readonly path: string
        readonly files: ReadonlyArray<IFileSelection>
      }
    }
  | {
      readonly id: number
      readonly method: 'repository.commit'
      readonly params: {
        readonly path: string
        readonly message: string
        readonly files: ReadonlyArray<IFileSelection>
      }
    }

/** Responses produced by the sidecar. */
export type SidecarResponse =
  | { readonly id: number; readonly result: unknown }
  | {
      readonly id: number
      readonly error: { readonly message: string; readonly stack?: string }
    }

/** Methods a host can call, in the shape the client needs to type them. */
export type SidecarMethod =
  | 'repository.open'
  | 'repository.status'
  | 'repository.history'
  | 'repository.diff'
  | 'repository.stage'
  | 'repository.discard'
  | 'repository.commit'

/** The parameters a method accepts, derived from the request union. */
export type SidecarParams<M extends SidecarMethod> = Extract<
  SidecarRequest,
  { method: M }
>['params']

/** The result each method produces. */
export interface ISidecarMethodResults {
  'repository.open': IRepositoryInfo
  'repository.status': IRepositoryStatus
  'repository.history': IRepositoryHistory
  'repository.diff': IFileDiff
  'repository.stage': IRepositoryStatus
  'repository.discard': IRepositoryStatus
  'repository.commit': ICommitResult
}

/** Runtime check for JSON that crossed the process boundary. */
export function isSidecarRequest(value: unknown): value is SidecarRequest {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const candidate = value as Record<string, unknown>

  return (
    typeof candidate.id === 'number' &&
    typeof candidate.method === 'string' &&
    typeof candidate.params === 'object' &&
    candidate.params !== null
  )
}
