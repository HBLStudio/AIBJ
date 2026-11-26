import assert from 'node:assert/strict'
import test from 'node:test'
import { humanizeJobText, jobErrorLabel, jobTypeLabel } from '../../shared/job-labels.js'

test('progress reminders expose Chinese job names and actionable errors instead of implementation identifiers', () => {
  assert.equal(jobTypeLabel('production.progress.summary'), '生产进度每日汇总')
  assert.equal(jobTypeLabel('production.progress.deliver'), '生产进度提醒发送')
  for (const code of ['progress_date_invalid', 'progress_summary_date_missing', 'progress_delivery_id_missing',
    'progress_delivery_receipt_uncertain', 'progress_delivery_data_changed', 'progress_delivery_chat_changed',
    'progress_delivery_before_schedule', 'progress_file_key_missing', 'progress_message_id_missing',
    'progress_file_invalid_502', 'progress_file_upload_failed_403', 'progress_send_invalid_502', 'progress_send_failed_403']) {
    assert.doesNotMatch(jobErrorLabel(code), /progress_|production\.progress/)
  }
  assert.match(jobErrorLabel('progress_file_upload_failed_403'), /403/)
  assert.equal(humanizeJobText('production.progress.deliver 未完成。原因：progress_delivery_receipt_uncertain'),
    '生产进度提醒发送 未完成。原因：提醒发送结果尚未确认，请先核对飞书回执，系统已停止自动补发以免重复')
})
