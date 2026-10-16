import assert from 'node:assert/strict'
import test from 'node:test'
import { runDeploymentDrill } from './deployment-drill.mjs'

test('local deployment drill keeps in-flight reads alive and reconnects SSE across cutover and rollback', async () => {
  const summary = await runDeploymentDrill()
  assert.deepEqual(summary, {
    cutover: 'drill-green',
    rollback: 'drill-blue',
    inFlightRelease: 'drill-blue',
    sseReconnectRelease: 'drill-green',
  })
})
