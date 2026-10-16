import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyDeadLetter, isDeadLetterRetryable } from './dead-letter-recovery.js'
import { isRetiredFeishuLogProjectionJob, RETIRED_FEISHU_LOG_PROJECTION_JOBS } from './retired-log-projections.js'

test('retired Feishu log-table projections are locally retryable leftovers', () => {
  assert.equal(RETIRED_FEISHU_LOG_PROJECTION_JOBS.length, 7)
  for (const jobType of RETIRED_FEISHU_LOG_PROJECTION_JOBS) {
    assert.equal(isRetiredFeishuLogProjectionJob(jobType), true)
    assert.equal(classifyDeadLetter({ jobType, errorSummary: 'quote_feishu_record_missing' }), 'retry_after_release')
    assert.equal(isDeadLetterRetryable('retry_after_release'), true)
  }
  assert.equal(isRetiredFeishuLogProjectionJob('feishu.quote.status.update'), false)
  assert.equal(classifyDeadLetter({
    jobType: 'feishu.quote.status.update',
    errorSummary: 'quote_feishu_record_missing',
    quoteExists: true,
    outboxExists: true,
  }), 'reconcile_external_record')
})
