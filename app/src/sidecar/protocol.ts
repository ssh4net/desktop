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

/** Serializable status of a repository working directory. */
export interface IRepositoryStatus {
  readonly branch: string | null
  readonly upstreamBranch: string | null
  readonly head: string | null
  readonly files: ReadonlyArray<IFileChange>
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
      readonly method: 'repository.stage'
      readonly params: {
        readonly path: string
        readonly files: ReadonlyArray<string>
      }
    }
  | {
      readonly id: number
      readonly method: 'repository.commit'
      readonly params: {
        readonly path: string
        readonly message: string
        readonly files: ReadonlyArray<string>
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
  | 'repository.stage'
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
  'repository.stage': IRepositoryStatus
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
