import {
  IResolvedStorageLane,
  ISyncSettings,
  normalizePathForMatching,
  resolveStorageLane,
} from '../models/sync-settings'

interface IHostPathStorageInfo {
  readonly path: string
  readonly kind: 'local' | 'network' | 'unknown'
  readonly detail: string
}

/**
 * Cache of OS-level storage detection keyed by normalized path so we don't
 * repeatedly query OS mount tables or Win32 `GetDriveTypeW`.
 */
const osDetectionCache = new Map<
  string,
  { readonly kind: 'local' | 'network' | 'unknown'; readonly detail: string }
>()

function getTauriInvoke():
  | (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>)
  | null {
  const tauri = (window as any).__TAURI__
  if (tauri && tauri.core && typeof tauri.core.invoke === 'function') {
    return tauri.core.invoke.bind(tauri.core)
  }
  return null
}

/**
 * Fallback heuristic when running outside Tauri (e.g. unit tests or Electron):
 * recognizes UNC paths (`\\server\share`) as network mounts.
 */
function fallbackDetectPath(path: string): {
  readonly kind: 'local' | 'network' | 'unknown'
  readonly detail: string
} {
  const trimmed = path.trim()
  if (
    trimmed.startsWith('\\\\?\\UNC\\') ||
    (trimmed.startsWith('\\\\') && !trimmed.startsWith('\\\\?\\'))
  ) {
    return { kind: 'network', detail: 'unc' }
  }
  return { kind: 'unknown', detail: 'undetected' }
}

/**
 * Populate the OS storage detection cache for a batch of repository paths
 * using Rust's non-root `host_classify_paths` command.
 */
export async function classifyPathsWithOS(
  paths: ReadonlyArray<string>
): Promise<void> {
  const uncached: string[] = []
  for (const p of paths) {
    const key = normalizePathForMatching(p)
    if (key.length > 0 && !osDetectionCache.has(key)) {
      uncached.push(p)
    }
  }
  if (uncached.length === 0) {
    return
  }

  const invoke = getTauriInvoke()
  if (invoke !== null) {
    try {
      const results = await invoke<ReadonlyArray<IHostPathStorageInfo>>(
        'host_classify_paths',
        { paths: uncached }
      )
      for (const info of results) {
        const key = normalizePathForMatching(info.path)
        if (key.length > 0) {
          osDetectionCache.set(key, { kind: info.kind, detail: info.detail })
        }
      }
      return
    } catch (e) {
      log.warn('[storage-classification] host_classify_paths failed', e)
    }
  }

  for (const p of uncached) {
    const key = normalizePathForMatching(p)
    if (key.length > 0) {
      osDetectionCache.set(key, fallbackDetectPath(p))
    }
  }
}

/**
 * Synchronously resolve a repository's storage lane using user settings +
 * cached OS detection. Call `classifyPathsWithOS` whenever the repo list
 * changes to keep OS detection warm.
 */
export function resolveRepositoryStorageLane(
  repoPath: string,
  settings: ISyncSettings
): IResolvedStorageLane {
  const key = normalizePathForMatching(repoPath)
  const detected = osDetectionCache.get(key) ?? fallbackDetectPath(repoPath)
  return resolveStorageLane(repoPath, settings, detected.kind, detected.detail)
}

/** Clear cached OS detections (e.g., if the user remounted drives). */
export function clearOSDetectionCache(): void {
  osDetectionCache.clear()
}
