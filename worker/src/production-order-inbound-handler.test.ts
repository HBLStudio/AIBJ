import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

test('production order inbound events are acknowledged without importing fields and skip pending deletes', () => {
  const source = fs.readFileSync(new URL('./job-handlers.ts', import.meta.url), 'utf8')
  const handler = source.slice(
    source.indexOf("if (job.job_type === 'feishu.production_order.sync')"),
    source.indexOf("if (job.job_type === 'feishu.new_quote.sync')"),
  )
  assert.match(handler, /syncProductionOrderFromFeishu/)
  assert.match(handler, /Ignoring Feishu production-order fields in the local workbench/)
  assert.match(handler, /completeSiblingInboundSyncJobs/)
  assert.match(handler, /jobType: 'feishu.production_order.sync'/)
  assert.match(handler, /skipDeleted: true/)
  assert.match(handler, /action !== 'deleted'/)
  assert.ok(handler.indexOf('const coalescedBefore = new Date()') < handler.indexOf('syncProductionOrderFromFeishu'))
  assert.ok(handler.indexOf('syncProductionOrderFromFeishu') < handler.indexOf('completeSiblingInboundSyncJobs'))
})
