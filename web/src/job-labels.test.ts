import assert from 'node:assert/strict'
import test from 'node:test'
import {
  humanizeJobText,
  jobErrorLabel,
  jobTypeLabel,
  productSubjectLabel,
  publicRecordLabel,
  quotePublicRef,
  syncDeadLetterBody,
  syncRetrySucceededBody,
  syncRetryingBody,
} from '../../shared/job-labels'

test('job labels hide raw types, error codes and local uuids', () => {
  assert.equal(jobTypeLabel('feishu.quote.sync'), '报价同步')
  assert.equal(jobTypeLabel('feishu.pre_recognition.create'), '生产要求预识别')
  assert.equal(jobTypeLabel('feishu.pre_recognition.sync'), '生产要求预识别结果')
  assert.equal(jobTypeLabel('feishu.notification.quote.pre_recognition'), '生产要求预识别通知')
  assert.equal(jobTypeLabel('feishu.notification.quote.submit_review'), '提交审核通知')
  assert.equal(jobTypeLabel('feishu.notification.quote.urgent'), '报价加急通知')
  assert.equal(jobTypeLabel('feishu.notification.labor.submit_review'), '工费提交审核通知')
  assert.equal(jobTypeLabel('feishu.notification.labor.urgent'), '工费加急通知')
  assert.equal(jobTypeLabel('feishu.notification.labor.order_created'), '工费下单通知')
  assert.equal(jobTypeLabel('feishu.notification.labor.approve'), '工费审核通过通知')
  assert.equal(jobTypeLabel('feishu.notification.labor.return'), '工费退回报价通知')
  assert.equal(jobTypeLabel('feishu.notification.labor.return_to_follower'), '工费退回跟单通知')
  assert.equal(jobTypeLabel('feishu.notification.labor.supplier_contract'), '工费合同下单通知')
  assert.equal(jobTypeLabel('feishu.contract.save-record'), '合同保存记录同步')
  assert.equal(jobTypeLabel('feishu.contract.export-record'), '合同导出记录同步')
  assert.equal(jobTypeLabel('feishu.contact.sync'), '通讯录同步')
  assert.equal(jobTypeLabel('ops.disk.retention'), '磁盘清理')
  assert.equal(jobErrorLabel('contact_directory_empty'), '飞书通讯录为空，已停止同步以免误将全员标为离职')
  assert.equal(jobTypeLabel('feishu.access_request.review_card'), '权限申请通知')
  assert.equal(jobTypeLabel('feishu.access_request.grant'), '权限开通')
  assert.equal(jobTypeLabel('feishu.reference.write'), '参考资料写回')
  assert.equal(jobErrorLabel('reference_write_id_missing'), '参考资料写回缺少记录')
  assert.equal(jobErrorLabel('contract_export_file_missing'), '导出文件缺失')
  assert.equal(jobErrorLabel('external_request_timeout'), '飞书请求超时')
  assert.equal(jobErrorLabel('RecordIdNotFound'), '飞书记录不存在')
  assert.equal(
    jobErrorLabel('Failed to create card content, ext=ErrCode: 100290; ErrMsg: there is an invalid user resource (at/person) in your card; ErrorValue: on_example;'),
    '飞书卡片无法识别人员',
  )
  assert.equal(publicRecordLabel('recvuNhPn15uE9'), 'recvuNhPn15uE9')
  assert.equal(publicRecordLabel('a1973436-4bfe-4868-8243-2c34f8689afe'), null)
  assert.equal(quotePublicRef('recvuNhPn15uE9'), '报价 recvuNhPn15uE9')
  assert.equal(quotePublicRef('a1973436-4bfe-4868-8243-2c34f8689afe'), '报价')
  assert.equal(productSubjectLabel({ material: 'S925', style: '项链' }), 'S925 · 项链')
})

test('humanizeJobText rewrites stored inbox copy without leaking internals', () => {
  assert.equal(
    humanizeJobText('feishu.quote.sync 已在第 2 次尝试中成功完成。'),
    '报价同步 已在第 2 次尝试中成功完成。',
  )
  assert.equal(
    humanizeJobText('feishu.quote.sync 执行失败，正在进行第 1/5 次自动重试。原因：external_request_timeout'),
    '报价同步 执行失败，正在进行第 1/5 次自动重试。原因：飞书请求超时',
  )
  assert.equal(
    humanizeJobText('报价 a1973436-4bfe-4868-8243-2c34f8689afe 已保存。'),
    '报价已保存。',
  )
  assert.equal(
    humanizeJobText('报价已复制，新的报价编号为 a1973436-4bfe-4868-8243-2c34f8689afe。'),
    '报价已复制到本地。',
  )
  assert.equal(
    humanizeJobText('提交审核通知未完成，正在进行第 2/5 次自动重试。原因：Failed to create card content, ext=ErrCode: 100290; ErrMsg: there is an invalid user resource (at/person) in your card; ErrorValue: on_example;'),
    '提交审核通知未完成，正在进行第 2/5 次自动重试。原因：飞书卡片无法识别人员',
  )
})

test('sync lifecycle bodies use Chinese job and error labels', () => {
  assert.equal(
    syncRetryingBody('feishu.quote.sync', 1, 5, 'external_request_timeout'),
    '报价同步未完成，正在进行第 1/5 次自动重试。原因：飞书请求超时',
  )
  assert.equal(
    syncRetryingBody('feishu.notification.quote.submit_review', 2, 5, 'Failed to create card content, ext=ErrCode: 100290; ErrMsg: there is an invalid user resource (at/person) in your card; ErrorValue: on_example;'),
    '提交审核通知未完成，正在进行第 2/5 次自动重试。原因：飞书卡片无法识别人员',
  )
  assert.equal(
    syncDeadLetterBody('feishu.quote.save-record', 6, 'quote_feishu_record_missing', 'job-1'),
    '保存记录同步已连续失败 6 次，自动重试已停止。原因：飞书记录尚未就绪。 请求 ID：job-1',
  )
  assert.equal(syncRetrySucceededBody('feishu.quote.sync', 2), '报价同步已在第 2 次尝试后完成。')
})
