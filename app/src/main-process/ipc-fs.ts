import { promises as fs } from 'fs'
import * as ipcMain from './ipc-main'

/**
 * Register the filesystem request channels used by renderer code that must
 * run without Node integration (for example the Chromium-free shell).
 *
 * The renderer already had unrestricted filesystem access through Node
 * integration, so these handlers preserve the existing capability rather than
 * widening it. Tightening them to a set of allowed roots is a follow-up.
 */
export function registerFileSystemHandlers(): void {
  ipcMain.handle('fs-read-file', (_, path, encoding) =>
    fs.readFile(path, encoding)
  )

  ipcMain.handle('fs-write-file', (_, path, contents, encoding) =>
    fs.writeFile(path, contents, encoding)
  )

  ipcMain.handle('fs-readdir', (_, path) => fs.readdir(path))

  ipcMain.handle('fs-mkdir', async (_, path, options) => {
    await fs.mkdir(path, options)
  })

  ipcMain.handle('fs-unlink', (_, path) => fs.unlink(path))

  ipcMain.handle('fs-readlink', (_, path) => fs.readlink(path))

  ipcMain.handle('fs-symlink', (_, target, path) => fs.symlink(target, path))

  ipcMain.handle('fs-stat', async (_, path) => {
    const stats = await fs.stat(path)

    return {
      size: stats.size,
      mtime: stats.mtime.toISOString(),
      isDirectory: stats.isDirectory(),
    }
  })

  ipcMain.handle('fs-rm', (_, path) => fs.rm(path))
}
