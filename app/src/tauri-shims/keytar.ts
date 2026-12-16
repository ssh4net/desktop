import { tauriInvoke } from './tauri-core'

export function getPassword(
  service: string,
  account: string
): Promise<string | null> {
  return tauriInvoke<string | null>('host_keyring_get', { service, account })
}

export function setPassword(
  service: string,
  account: string,
  password: string
): Promise<void> {
  return tauriInvoke<void>('host_keyring_set', { service, account, password })
}

export function deletePassword(
  service: string,
  account: string
): Promise<boolean> {
  return tauriInvoke<boolean>('host_keyring_delete', { service, account })
}

// eslint-disable-next-line no-restricted-syntax
export default {
  getPassword,
  setPassword,
  deletePassword,
}
