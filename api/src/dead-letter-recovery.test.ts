import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyDeadLetter, isDeadLetterRetryable } from '../../shared/dead-letter-recovery.js'
import { residualInboundEventSql, summarizeOperationsHealth } from '../../shared/operations-health.js'
import { jobErrorLabel } from '../../shared/job-labels.js'

test('classifies known dead letters and only marks repair-complete cases retryable', () => {
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.quote.sync',
    errorSummary: 'RecordIdNotFound',
    quoteExists: false,
    recordId: 'rec123',
  }), 'archive_or_ignore')
  assert.equal(isDeadLetterRetryable('archive_or_ignore'), false)
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.reference.sync',
    errorSummary: 'RecordIdNotFound',
    recordId: 'recReferenceDeleted',
  }), 'archive_or_ignore')
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.production_order.sync',
    errorSummary: 'RecordIdNotFound',
    recordId: 'recProdDeleted',
  }), 'archive_or_ignore')
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.quote.save-record',
    errorSummary: 'quote_feishu_record_missing',
    quoteExists: true,
    outboxExists: true,
  }), 'retry_after_release')
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.reference.sync',
    errorSummary: 'reference_sync_revision_missing',
    recordId: 'recRef',
  }), 'retry_after_release')
  assert.equal(isDeadLetterRetryable('retry_after_release'), true)
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.role.sync',
    errorSummary: 'role_union_id_missing',
  }), 'fix_identity_data')
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.notification.quote.submit_review',
    errorSummary: 'App does not enable bot feature. Refer to the documentation',
  }), 'fix_bot_configuration')
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.quote.status.update',
    errorSummary: 'SingleSelectFieldConvFail',
  }), 'fix_base_field_mapping')
  assert.equal(isDeadLetterRetryable('manual_review'), true)
  assert.equal(classifyDeadLetter({ jobType: 'feishu.contact.sync', errorSummary: 'fetch failed' }), 'manual_review')
  assert.equal(classifyDeadLetter({ jobType: 'feishu.contact.sync', errorSummary: 'feishu_dns_unavailable' }), 'check_feishu_connection')
  assert.equal(isDeadLetterRetryable('check_feishu_connection'), true)
  assert.equal(classifyDeadLetter({ jobType: 'feishu.contact.sync', errorSummary: 'feishu_dns_unavailable', contactSyncQueued: true }), 'contact_sync_queued')
  assert.equal(isDeadLetterRetryable('contact_sync_queued'), false)
  assert.equal(classifyDeadLetter({
    jobType: 'production.progress.deliver', errorSummary: 'fetch failed', progressSummaryDate: '2026-12-20',
    currentProgressDate: '2026-12-21', progressFirstSendAttempted: false, progressHasReceipt: false, progressDeliveryStatus: 'pending',
  }), 'expire_progress_delivery')
  assert.equal(isDeadLetterRetryable('expire_progress_delivery'), true)
  assert.equal(classifyDeadLetter({
    jobType: 'production.progress.deliver', errorSummary: 'fetch failed', progressSummaryDate: '2026-12-20',
    currentProgressDate: '2026-12-21', progressFirstSendAttempted: true, progressHasReceipt: false, progressDeliveryStatus: 'pending',
  }), 'manual_review')
  assert.equal(classifyDeadLetter({ jobType: 'production.progress.deliver', errorSummary: 'progress_delivery_receipt_uncertain' }), 'confirm_progress_receipt')
  assert.equal(isDeadLetterRetryable('confirm_progress_receipt'), false)
})

test('health summary ignores inbound leftovers and flags live backlog', () => {
  assert.deepEqual(summarizeOperationsHealth({
    activeJobs: 0,
    oldestActiveAgeSeconds: null,
    deadLetter: 0,
    deadLetterLast24h: 0,
    inboundLivePending: 0,
  }), { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' })
  assert.deepEqual(summarizeOperationsHealth({
    activeJobs: 0,
    oldestActiveAgeSeconds: null,
    deadLetter: 19,
    deadLetterLast24h: 0,
    inboundLivePending: 0,
  }), { level: 'attention', title: '需要关注', detail: '19 条历史失败待人工处理。' })
  assert.equal(summarizeOperationsHealth({
    activeJobs: 2,
    oldestActiveAgeSeconds: 40 * 60,
    deadLetter: 0,
    deadLetterLast24h: 0,
    inboundLivePending: 0,
  }).level, 'problem')
  assert.equal(summarizeOperationsHealth({
    activeJobs: 0,
    oldestActiveAgeSeconds: null,
    deadLetter: 19,
    deadLetterLast24h: 1,
    inboundLivePending: 0,
  }).level, 'problem')
})

test('residual inbound SQL skips live jobs and rejects unsafe aliases', () => {
  const sql = residualInboundEventSql('e')
  assert.match(sql, /e\.status = 'pending'/)
  assert.match(sql, /j\.status IN \('pending', 'retrying', 'running'\)/)
  assert.match(sql, /j\.payload->>'eventId' = e\.event_id/)
  assert.match(sql, /j\.payload->>'recordId' = e\.record_id/)
  assert.throws(() => residualInboundEventSql('e;drop'), /invalid_sql_alias/)
})

test('job error labels cover ops dead-letter summaries', () => {
  assert.equal(jobErrorLabel('role_union_id_missing'), '人员缺少 union_id')
  assert.equal(jobErrorLabel('invalid input syntax for type uuid: "on_example"'), '人员标识不是有效的 union_id')
  assert.equal(jobErrorLabel('App does not enable bot feature. Refer to the documentation to fix the er'), '飞书应用未开通机器人能力')
  assert.equal(jobErrorLabel('fetch failed'), '连接外部服务失败，具体原因请核对运行日志')
  assert.equal(jobErrorLabel('feishu_dns_unavailable'), '服务器暂时无法解析飞书域名')
})
