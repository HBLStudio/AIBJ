import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

test('new quote field updates mark production quotes and contracts synced', () => {
  const source = fs.readFileSync(new URL('./job-handlers.ts', import.meta.url), 'utf8')
    + fs.readFileSync(new URL('./notification-jobs.ts', import.meta.url), 'utf8')
  const handler = source.slice(source.indexOf("if (job.job_type === 'feishu.new_quote.update')"), source.indexOf("if (job.job_type === 'feishu.new_quote.create')"))
  assert.match(handler, /UPDATE labor_fee_confirmations SET sync_status = 'synced'/)
  assert.match(handler, /UPDATE production_quotes SET sync_status = 'synced'/)
  assert.match(handler, /UPDATE supplier_contracts SET sync_status = 'synced'/)
  assert.match(handler, /pickFeishuNewQuoteUpdateFields/)
  assert.match(handler, /合同状态/)
  assert.match(source, /isRetiredFeishuLogProjectionJob/)
  assert.match(source, /feishu\.notification\.labor\.comment/)
})

test('new quote added sync enqueues labor order-created notification before marking inbound processed', () => {
  const source = fs.readFileSync(new URL('./job-handlers.ts', import.meta.url), 'utf8')
    + fs.readFileSync(new URL('./notification-jobs.ts', import.meta.url), 'utf8')
  const handler = source.slice(source.indexOf("if (job.job_type === 'feishu.new_quote.sync')"), source.indexOf("if (job.job_type === 'feishu.new_quote.update')"))
  assert.match(handler, /syncNewQuoteFromFeishu/)
  assert.match(handler, /optionalPayloadString\(payload, 'eventId'\)/)
  assert.match(handler, /shouldNotifyLaborOrderCreated\(action\)/)
  assert.match(handler, /enqueueLaborOrderCreatedNotification\(pool, config, recordId\)/)
  assert.ok(handler.indexOf('enqueueLaborOrderCreatedNotification') < handler.indexOf("UPDATE inbound_events SET status = 'processed'"))
  assert.match(handler, /completeSiblingInboundSyncJobs/)
  assert.match(handler, /jobType: 'feishu.new_quote.sync'/)
  assert.match(handler, /skipDeleted: true/)
  assert.match(handler, /action !== 'deleted'/)
  assert.match(source, /job\.job_type === 'feishu\.notification\.labor\.order_created'/)
  assert.match(source, /sendLaborOrderCreatedNotification/)
  assert.match(source, /feishu\.notification\.labor\.approve/)
  assert.match(source, /feishu\.notification\.labor\.return_to_follower/)
  assert.match(source, /feishu\.notification\.labor\.supplier_contract/)
  assert.match(source, /sendLaborOutcomeNotification/)
})
