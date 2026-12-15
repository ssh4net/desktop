import { isSidecarRequest } from './protocol'
import { handleSidecarRequest } from './server'

/**
 * Process one line written by the host.
 *
 * Returns the JSON response to write back, or null when the line carries no
 * request. Malformed input produces an error response rather than an
 * exception, matching the behaviour of valid requests that fail.
 */
export async function handleSidecarLine(line: string): Promise<string | null> {
  if (line.trim().length === 0) {
    return null
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return errorResponse('Invalid JSON')
  }

  if (!isSidecarRequest(parsed)) {
    return errorResponse('Invalid sidecar request')
  }

  return JSON.stringify(await handleSidecarRequest(parsed))
}

function errorResponse(message: string): string {
  return JSON.stringify({ id: -1, error: { message } })
}
