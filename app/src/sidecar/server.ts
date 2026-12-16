import { assertNever } from '../lib/fatal-error'
import {
  commitRepository,
  discardRepositoryFiles,
  getFileDiff,
  getRepositoryHistory,
  getRepositoryStatus,
  openRepository,
  stageRepositoryFiles,
} from './git-service'
import type { SidecarRequest, SidecarResponse } from './protocol'

/**
 * Handle one sidecar request.
 *
 * Never throws: failures are converted to an error response so a single bad
 * request cannot take down the process.
 */
export async function handleSidecarRequest(
  request: SidecarRequest
): Promise<SidecarResponse> {
  try {
    switch (request.method) {
      case 'repository.open':
        return {
          id: request.id,
          result: await openRepository(request.params.path),
        }

      case 'repository.status':
        return {
          id: request.id,
          result: await getRepositoryStatus(request.params.path),
        }

      case 'repository.history':
        return {
          id: request.id,
          result: await getRepositoryHistory(
            request.params.path,
            request.params.limit
          ),
        }

      case 'repository.diff':
        return {
          id: request.id,
          result: await getFileDiff(request.params.path, request.params.file),
        }

      case 'repository.stage':
        return {
          id: request.id,
          result: await stageRepositoryFiles(
            request.params.path,
            request.params.files
          ),
        }

      case 'repository.discard':
        return {
          id: request.id,
          result: await discardRepositoryFiles(
            request.params.path,
            request.params.files
          ),
        }

      case 'repository.commit':
        return {
          id: request.id,
          result: await commitRepository(
            request.params.path,
            request.params.message,
            request.params.files
          ),
        }

      default:
        return assertNever(request, 'Unknown sidecar method')
    }
  } catch (error) {
    return {
      id: request.id,
      error: {
        message: error instanceof Error ? error.message : `${error}`,
        stack: error instanceof Error ? error.stack : undefined,
      },
    }
  }
}
