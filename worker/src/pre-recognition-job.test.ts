import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

test('pre-recognition create failures mark the local job before the worker retries', () => {
  const source = fs.readFileSync(new URL('./pre-recognition-jobs.ts', import.meta.url), 'utf8')
  const create = source.slice(source.indexOf('export async function handlePreRecognitionCreateJob'), source.indexOf('export async function handlePreRecognitionSyncJob'))
  assert.match(create, /pushPreRecognitionToFeishu/)
  assert.ok(create.indexOf('markPreRecognitionJobFailed') < create.indexOf('throw error'))
  assert.ok(create.indexOf('throw error') < create.indexOf('COMPLETE_OUTBOX_SQL'))
  assert.match(create, /isPermanentJobError\(error\) \|\| job\.attempts >= job\.max_attempts/)
})

test('pre-recognition sync fails a deleted record and coalesces later output events', () => {
  const handlers = fs.readFileSync(new URL('./job-handlers.ts', import.meta.url), 'utf8')
    + fs.readFileSync(new URL('./notification-jobs.ts', import.meta.url), 'utf8')
  const source = fs.readFileSync(new URL('./pre-recognition-jobs.ts', import.meta.url), 'utf8')
  assert.match(handlers, /job\.job_type === 'feishu\.pre_recognition\.create'/)
  assert.match(handlers, /job\.job_type === 'feishu\.pre_recognition\.sync'/)
  assert.match(handlers, /feishu\.notification\.quote\.pre_recognition/)
  assert.match(handlers, /sendPendingFeishuTextNotification/)
  const sync = source.slice(source.indexOf('export async function handlePreRecognitionSyncJob'))
  assert.match(sync, /syncPreRecognitionFromFeishu\(pool, config, recordId, eventId\)/)
  assert.match(sync, /action !== 'deleted'/)
  assert.match(sync, /markPreRecognitionRecordFailed/)
  assert.match(sync, /pre_recognition_record_deleted/)
  assert.ok(sync.indexOf('syncPreRecognitionFromFeishu') < sync.indexOf("UPDATE inbound_events SET status = 'processed'"))
  assert.match(sync, /completeSiblingInboundSyncJobs/)
  assert.match(sync, /jobType: 'feishu\.pre_recognition\.sync'/)
  assert.match(sync, /finalizeInboundJobSyncRecord/)
})
