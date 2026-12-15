// Must be first: it installs the globals other modules read while loading.
import './globals'

import { createInterface } from 'readline'
import { handleSidecarLine } from './line-protocol'

const input = createInterface({ input: process.stdin, crlfDelay: Infinity })

// Git operations mutate shared repository state, so requests are handled one at
// a time even if the host writes several lines at once.
let queue: Promise<void> = Promise.resolve()

input.on('line', line => {
  queue = queue.then(async () => {
    const response = await handleSidecarLine(line)

    if (response !== null) {
      process.stdout.write(`${response}\n`)
    }
  })
})

input.on('close', () => {
  queue.then(() => process.exit(0))
})
