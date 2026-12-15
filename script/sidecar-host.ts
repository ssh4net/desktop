import { createServer, IncomingMessage, Server, ServerResponse } from 'http'
import { readFile } from 'fs/promises'
import { extname, resolve, sep } from 'path'

/** The sidecar as the host sees it. */
export interface ISidecarProcess {
  /** Send one request line. The implementation appends the newline. */
  write(line: string): void
  /** Subscribe to response lines. */
  onLine(listener: (line: string) => void): void
}

export interface ISidecarHostOptions {
  /** Directory holding the built renderer. */
  readonly root: string
  /** Repository the dev page opens. */
  readonly repositoryPath: string
  readonly sidecar: ISidecarProcess
}

const contentTypes: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
}

const maxRequestBytes = 1024 * 1024

/**
 * Serve the sidecar-backed renderer to a browser and bridge it to the sidecar.
 *
 * The browser side is deliberately simple: responses arrive as server-sent
 * events and requests are posted back. That keeps the host free of extra
 * dependencies and mirrors what a native shell has to do, where a command sends
 * a line and an event delivers the response.
 */
export function createSidecarHostServer(options: ISidecarHostOptions): Server {
  const clients = new Set<ServerResponse>()

  options.sidecar.onLine(line => {
    for (const client of clients) {
      client.write(`data: ${line}\n\n`)
    }
  })

  return createServer((request, response) => {
    handleRequest(request, response, options, clients).catch(error => {
      if (!response.headersSent) {
        response.writeHead(500, { 'Content-Type': 'text/plain' })
      }

      response.end(`${error instanceof Error ? error.message : `${error}`}`)
    })
  })
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: ISidecarHostOptions,
  clients: Set<ServerResponse>
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost')

  if (url.pathname === '/sidecar/events') {
    openEvents(request, response, clients)
    return
  }

  if (url.pathname === '/sidecar/send' && request.method === 'POST') {
    await forwardToSidecar(request, response, options.sidecar)
    return
  }

  if (url.pathname === '/') {
    const path = encodeURIComponent(options.repositoryPath)
    response.writeHead(302, { Location: `/dev.html?path=${path}` })
    response.end()
    return
  }

  await serveStatic(url.pathname, response, options.root)
}

function openEvents(
  request: IncomingMessage,
  response: ServerResponse,
  clients: Set<ServerResponse>
): void {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  response.write(': connected\n\n')
  response.socket?.setNoDelay(true)

  clients.add(response)
  request.on('close', () => clients.delete(response))
}

async function forwardToSidecar(
  request: IncomingMessage,
  response: ServerResponse,
  sidecar: ISidecarProcess
): Promise<void> {
  const body = await readBody(request)

  if (body.trim().length === 0) {
    response.writeHead(400, { 'Content-Type': 'text/plain' })
    response.end('Empty request')
    return
  }

  sidecar.write(body.trim())
  response.writeHead(204)
  response.end()
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0

  for await (const chunk of request) {
    size += chunk.length
    if (size > maxRequestBytes) {
      throw new Error('Request too large')
    }
    chunks.push(chunk as Buffer)
  }

  return Buffer.concat(chunks).toString('utf8')
}

async function serveStatic(
  pathname: string,
  response: ServerResponse,
  root: string
): Promise<void> {
  const base = resolve(root)
  const file = resolve(base, decodeURIComponent(pathname).replace(/^\/+/, ''))

  if (file !== base && !file.startsWith(`${base}${sep}`)) {
    response.writeHead(403, { 'Content-Type': 'text/plain' })
    response.end('Forbidden')
    return
  }

  try {
    const contents = await readFile(file)

    response.writeHead(200, {
      'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
    })
    response.end(contents)
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain' })
    response.end('Not found')
  }
}
