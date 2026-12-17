import { describe, it } from 'node:test'
import assert from 'node:assert'
import { StatsStore } from '../../src/lib/stats'
import { getHasOptedOutOfStats } from '../../src/lib/stats/stats-store'
import { TestStatsDatabase } from '../helpers/databases'
import { TestActivityMonitor } from '../helpers/test-activity-monitor'

describe('StatsStore (telemetry removed)', () => {
  it('always reports opted out and never submits usage stats', async () => {
    const statsDb = new TestStatsDatabase()
    const store = new StatsStore(statsDb, new TestActivityMonitor())

    assert.strictEqual(getHasOptedOutOfStats(), true)
    assert.strictEqual(store.getOptOut(), true)
    await store.setOptOut(false, true)
    assert.strictEqual(store.getOptOut(), true)
    assert.strictEqual(await store.sendStats([], []), false)
    statsDb.close()
  })
})
