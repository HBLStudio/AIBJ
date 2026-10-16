import assert from 'node:assert/strict'
import test from 'node:test'
import { jobLeasePriority, jobLeasePrioritySql } from './job-priority.js'

test('keeps quote creates ahead of inbound quote sync', () => {
  assert.equal(jobLeasePriority('feishu.quote.create'), 0)
  assert.equal(jobLeasePriority('feishu.notification.quote.submit_review'), 0)
  assert.equal(jobLeasePriority('feishu.notification.quote.urgent'), 0)
  assert.equal(jobLeasePriority('feishu.notification.labor.submit_review'), 0)
  assert.equal(jobLeasePriority('feishu.notification.labor.urgent'), 0)
  assert.equal(jobLeasePriority('feishu.notification.labor.order_created'), 0)
  assert.equal(jobLeasePriority('feishu.notification.labor.approve'), 0)
  assert.equal(jobLeasePriority('feishu.notification.labor.supplier_contract'), 0)
  assert.equal(jobLeasePriority('feishu.quote.save-record'), 0)
  assert.equal(jobLeasePriority('feishu.quote.sync'), 1)
  assert.equal(jobLeasePriority('feishu.pre_recognition.create'), 0)
  assert.equal(jobLeasePriority('feishu.notification.quote.pre_recognition'), 0)
  assert.equal(jobLeasePriority('feishu.pre_recognition.sync'), 1)
  assert.equal(jobLeasePriority('feishu.contact.sync'), 1)
  assert.equal(jobLeasePriority('feishu.reference.write'), 0)
  assert.equal(jobLeasePriority('feishu.reference.sync'), 1)
  assert.equal(jobLeasePriority('feishu.pearl_price.sync'), 1)
  assert.equal(jobLeasePriority('ops.disk.retention'), 2)
})

test('does not let recognition timeouts jump ahead of quote sync', () => {
  assert.equal(jobLeasePriority('quote.recognition.timeout'), jobLeasePriority('feishu.quote.sync'))
  assert.ok(jobLeasePriority('quote.recognition.timeout') > jobLeasePriority('feishu.quote.create'))
  assert.equal(jobLeasePriority('feishu.notification.quote.recognition_timeout'), 0)
  const sql = jobLeasePrioritySql()
  assert.match(sql, /'feishu.quote.sync'/)
  assert.match(sql, /'quote.recognition.timeout'/)
  assert.doesNotMatch(
    sql.slice(0, sql.indexOf('THEN 0')),
    /'quote.recognition.timeout'/,
  )
})

test('boosts inbound quote sync for live recognizing quotes ahead of save-record', () => {
  const sql = jobLeasePrioritySql()
  assert.match(sql, /THEN -1/)
  assert.ok(sql.indexOf('THEN -1') < sql.indexOf('THEN 0'))
  assert.match(sql, /job_type = 'feishu.quote.sync'/)
  assert.match(sql, /payload->>'recordId'/)
  assert.match(sql, /识别中/)
  assert.match(sql, /q\.deleted_at IS NULL/)
  assert.doesNotMatch(sql.slice(0, sql.indexOf('THEN -1')), /quote\.recognition\.timeout/)
  assert.equal(jobLeasePriority('feishu.quote.sync'), 1)
  assert.equal(jobLeasePriority('feishu.quote.save-record'), 0)
})
