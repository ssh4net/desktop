import { probeEndpointVersion } from './api'
import { isGHES, supportsShortLivedTokens } from './endpoint-capabilities'
import { enableShortLivedTokens } from './feature-flag'

const requestTimeout = 5_000

/**
 * Determine whether to request short-lived tokens without pinging Central with
 * installation telemetry.
 */
export async function shouldRequestShortLivedTokens(
  endpoint: string
): Promise<boolean> {
  if (isGHES(endpoint)) {
    await probeEndpointVersion(endpoint, requestTimeout)
    if (!supportsShortLivedTokens(endpoint)) {
      return false
    }
  }

  return enableShortLivedTokens()
}
