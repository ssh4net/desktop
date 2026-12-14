import type { Stats } from 'fs'
import * as ipcRenderer from './ipc-renderer'

/**
 * Renderer-side implementation of the subset of `fs/promises` used by the UI.
 *
 * The webpack build for Chromium-free hosts aliases `fs/promises` to this
 * module so existing call sites keep working while the actual filesystem
 * access happens in the main process (or its Node sidecar).
 */

export function readFile(path: string, encoding: 'utf8'): Promise<string> {
  return ipcRenderer.invoke('fs-read-file', path, encoding)
}

export function writeFile(
  path: string,
  contents: string,
  encoding?: 'utf8'
): Promise<void> {
  return ipcRenderer.invoke('fs-write-file', path, contents, encoding)
}

export function readdir(path: string): Promise<string[]> {
  return ipcRenderer.invoke('fs-readdir', path)
}

export function mkdir(
  path: string,
  options?: { readonly recursive?: boolean }
): Promise<void> {
  return ipcRenderer.invoke('fs-mkdir', path, options)
}

export function unlink(path: string): Promise<void> {
  return ipcRenderer.invoke('fs-unlink', path)
}

export function readlink(path: string): Promise<string> {
  return ipcRenderer.invoke('fs-readlink', path)
}

export function symlink(target: string, path: string): Promise<void> {
  return ipcRenderer.invoke('fs-symlink', target, path)
}

export function rm(path: string): Promise<void> {
  return ipcRenderer.invoke('fs-rm', path)
}

export async function stat(path: string): Promise<Stats> {
  const stats = await ipcRenderer.invoke('fs-stat', path)

  // Only the members used by the UI are reconstructed. Call sites are
  // TypeScript-checked against the real `Stats` type.
  return {
    size: stats.size,
    mtime: new Date(stats.mtime),
    isDirectory: () => stats.isDirectory,
  } as unknown as Stats
}
