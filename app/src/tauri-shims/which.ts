import { tauriInvoke } from './tauri-core'

// eslint-disable-next-line no-restricted-syntax
export default async function which(
  command: string,
  options?: { nothrow?: boolean }
): Promise<string | null> {
  const found = await tauriInvoke<string | null>('host_which', { command })
  if (found) {
    return found
  }
  if (options?.nothrow) {
    return null
  }
  const err = new Error(`not found: ${command}`) as NodeJS.ErrnoException
  err.code = 'ENOENT'
  throw err
}
