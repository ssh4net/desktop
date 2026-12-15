import { spawn, ChildProcessWithoutNullStreams } from 'child_process'
import { createInterface } from 'readline'
import type { ISidecarConnection } from './client'

/** A connection backed by a child process, for development and tests. */
export interface IChildProcessConnection extends ISidecarConnection {
  /** Terminate the sidecar process. */
  dispose(): void
}

/**
 * Start the sidecar as a child process and talk to it over stdio.
 *
 * A Chromium-free shell will provide its own connection instead, forwarding
 * these same lines through its IPC, but running the sidecar directly keeps the
 * boundary testable without a window.
 */
export function spawnSidecar(
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd?: string; readonly env?: NodeJS.ProcessEnv } = {}
): IChildProcessConnection {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  const listeners = new Set<(line: string) => void>()
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })

  lines.on('line', line => {
    for (const listener of listeners) {
      listener(line)
    }
  })

  // The sidecar reports failures as responses, so anything on stderr is
  // diagnostic. Forward it rather than letting the pipe fill and stall it.
  child.stderr.on('data', chunk => process.stderr.write(chunk))

  return {
    write: line => child.stdin.write(`${line}\n`),
    onLine: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dispose: () => stop(child),
  }
}

function stop(child: ChildProcessWithoutNullStreams): void {
  if (child.exitCode === null && child.signalCode === null) {
    child.stdin.end()
    child.kill()
  }
}
