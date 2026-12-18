import { access } from 'fs/promises'
import constant from 'lodash/constant'

/**
 * Returns a value indicating whether or not the provided path exists (as in
 * whether it's visible to the current process or not).
 */
export const pathExists = (path: string) =>
  access(path).then(constant(true), constant(false))

/**
 * Batch existence check for multiple paths. Uses Tauri's single-IPC
 * `fs_paths_exist` command when available to minimize round-trips on SMB
 * shares, falling back to parallel `pathExists` calls otherwise.
 */
export async function pathsExistBatch(
  paths: ReadonlyArray<string>
): Promise<ReadonlyArray<boolean>> {
  if (paths.length === 0) {
    return []
  }

  const tauri = typeof window !== 'undefined' ? (window as any).__TAURI__ : null
  if (tauri && tauri.core && typeof tauri.core.invoke === 'function') {
    try {
      return await tauri.core.invoke('fs_paths_exist', { paths: [...paths] })
    } catch {
      // Fall back to individual checks
    }
  }

  return Promise.all(paths.map(pathExists))
}
