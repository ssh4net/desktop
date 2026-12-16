import { describe, it } from 'node:test'
import assert from 'node:assert'

import {
  createTauriBridge,
  ITauriGlobal,
  sidecarLineEvent,
} from '../../../../src/ui/sidecar/host/tauri-bridge'

function fakeTauri() {
  const invocations: Array<{
    command: string
    args?: Record<string, unknown>
  }> = []
  const listened: Array<string> = []
  let handler: ((event: { payload: string }) => void) | undefined

  const tauri: ITauriGlobal = {
    core: {
      invoke: async (command, args) => {
        invocations.push({ command, args })
        return undefined
      },
    },
    event: {
      listen: async (event, next) => {
        listened.push(event)
        handler = next
        return () => {}
      },
    },
  }

  return {
    tauri,
    invocations,
    listened,
    emit: (line: string) => handler?.({ payload: line }),
  }
}

describe('createTauriBridge', () => {
  it('sends requests through the sidecar_send command', async () => {
    const fake = fakeTauri()
    const bridge = createTauriBridge(fake.tauri)

    bridge.send('{"id":1,"method":"repository.status","params":{}}')

    assert.deepEqual(fake.invocations, [
      {
        command: 'sidecar_send',
        args: { line: '{"id":1,"method":"repository.status","params":{}}' },
      },
    ])
  })

  it('subscribes to sidecar-line events and forwards payloads', () => {
    const fake = fakeTauri()
    const bridge = createTauriBridge(fake.tauri)
    const received: Array<string> = []

    bridge.subscribe(line => received.push(line))
    assert.deepEqual(fake.listened, [sidecarLineEvent])

    fake.emit('{"id":1,"result":{}}')

    assert.deepEqual(received, ['{"id":1,"result":{}}'])
  })

  it('buffers responses that arrive before a subscriber is ready', () => {
    const fake = fakeTauri()
    const bridge = createTauriBridge(fake.tauri)

    fake.emit('{"id":1,"result":{"early":true}}')
    fake.emit('{"id":2,"result":{}}')

    const received: Array<string> = []
    bridge.subscribe(line => received.push(line))

    assert.deepEqual(received, [
      '{"id":1,"result":{"early":true}}',
      '{"id":2,"result":{}}',
    ])

    // The buffer is drained, so a later subscriber does not see old lines.
    const later: Array<string> = []
    bridge.subscribe(line => later.push(line))
    assert.deepEqual(later, [])

    fake.emit('{"id":3,"result":{}}')
    assert.deepEqual(received.at(-1), '{"id":3,"result":{}}')
    assert.deepEqual(later, ['{"id":3,"result":{}}'])
  })
})
