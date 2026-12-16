import { describe, it } from 'node:test'
import assert from 'node:assert'

import {
  connectionFromBridge,
  readRepositoryPath,
} from '../../../../src/ui/sidecar/bridge'

describe('readRepositoryPath', () => {
  it('reads the path to open', () => {
    assert.equal(
      readRepositoryPath('?path=%2Fhome%2Fme%2Fproject'),
      '/home/me/project'
    )
  })

  it('returns null when the parameter is missing or empty', () => {
    assert.equal(readRepositoryPath(''), null)
    assert.equal(readRepositoryPath('?path='), null)
  })

  it('falls back to the path supplied by a native host', () => {
    assert.equal(readRepositoryPath('', '/home/me/project'), '/home/me/project')
    assert.equal(readRepositoryPath('', ''), null)
  })

  it('prefers the query parameter over the host path', () => {
    assert.equal(
      readRepositoryPath('?path=%2Ffrom-query', '/from-host'),
      '/from-query'
    )
  })
})

describe('connectionFromBridge', () => {
  it('forwards writes and subscribes to response lines', () => {
    const sent: string[] = []
    let listener: ((line: string) => void) | undefined

    const connection = connectionFromBridge({
      send: line => sent.push(line),
      subscribe: next => (listener = next),
    })

    connection.write('{"id":1}')
    connection.onLine(line => listener?.(line))

    assert.deepEqual(sent, ['{"id":1}'])

    const received: string[] = []
    connection.onLine(line => received.push(line))
    listener?.('{"id":1,"result":{}}')

    assert.deepEqual(received, ['{"id":1,"result":{}}'])
  })
})
