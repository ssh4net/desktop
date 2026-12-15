import { spawn } from 'child_process'
import { createInterface } from 'readline'
import { join } from 'path'
import { createSidecarHostServer } from './sidecar-host'

function getPortOrDefault() {
  const port = process.env.PORT
  if (port != null) {
    const result = parseInt(port)
    if (isNaN(result)) {
      throw new Error(`Unable to parse '${port}' into valid number`)
    }
    return result
  }

  return 5180
}

const repositoryPath = process.argv[2]
if (repositoryPath === undefined) {
  console.error('Usage: npm run start:sidecar -- <repository path>')
  process.exit(1)
}

const projectRoot = join(__dirname, '..')
const sidecarEntry = join(projectRoot, 'app', 'src', 'sidecar', 'main.ts')

const child = spawn(process.execPath, ['--import', 'tsx', sidecarEntry], {
  cwd: projectRoot,
  stdio: ['pipe', 'pipe', 'inherit'],
})

const listeners = new Set<(line: string) => void>()

createInterface({ input: child.stdout, crlfDelay: Infinity }).on(
  'line',
  line => {
    for (const listener of listeners) {
      listener(line)
    }
  }
)

child.on('exit', code => {
  console.error(`Sidecar exited with code ${code}`)
  process.exit(1)
})

const server = createSidecarHostServer({
  root: join(projectRoot, 'out', 'sidecar'),
  repositoryPath,
  sidecar: {
    write: line => child.stdin.write(`${line}\n`),
    onLine: listener => {
      listeners.add(listener)
    },
  },
})

const port = getPortOrDefault()

server.listen(port, 'localhost')
server.on('listening', () => {
  console.log(`Sidecar preview: http://localhost:${port}/`)
  console.log(`Repository: ${repositoryPath}`)
})
server.on('error', (error: Error) => {
  console.error(error)
  process.exit(1)
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    child.kill()
    server.close()
    process.exit(0)
  })
}
