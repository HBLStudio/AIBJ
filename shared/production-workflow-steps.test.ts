import assert from 'node:assert/strict'
import test from 'node:test'
import { productionStepDescription, productionWorkflowReturnTargets, productionWorkflowStepEvent, productionWorkflowSteps } from './production-workflow-steps.js'

test('creation events do not appear under CAD submission or assignment nodes', () => {
  for (const action of ['production_order.create', 'production_order.create_manual', 'create', 'create_manual']) {
    for (const status of ['待指派跟单员', '待提交CAD', '待确认供应商']) {
      const steps = productionWorkflowSteps(status, '样品')
      for (const step of steps) assert.equal(productionWorkflowStepEvent(step, [{ action }]), undefined)
    }
  }
})

test('return targets contain only unique completed workflow statuses before the current node', () => {
  const targets = productionWorkflowReturnTargets('待确认供应商', '样品', {
    workflowEvents: [
      { action: 'production_order.confirm_order', afterStatus: '待提交CAD' },
      { action: 'production_order.submit_cad', beforeStatus: '待提交CAD', afterStatus: '待确认CAD' },
      { action: 'production_order.confirm_cad:可生产', beforeStatus: '待确认CAD', afterStatus: '待确认供应商', cadResult: '可生产' },
    ],
  })
  assert.deepEqual(targets.map((target) => target.status), [])
})

test('return targets collapse repeated sample rounds and exclude terminal nodes', () => {
  const events = [
    { action: 'production_order.submit_sample_photos' },
    { action: 'production_order.confirm_sample', sampleResult: '重新做' },
    { action: 'production_order.confirm_remake', remakeResult: '可以重新提供样品' },
  ]
  const targets = productionWorkflowReturnTargets('待重新做判断', '样品', { workflowEvents: events })
  assert.deepEqual(targets, [])
  assert.equal(new Set(targets.map((target) => target.status)).size, targets.length)
  for (const status of ['待指派跟单员', '待确认作废', '已完成', '已作废']) {
    assert.deepEqual(productionWorkflowReturnTargets(status, '样品'), [])
  }
})

test('return targets exclude skipped paths, source sample phases and later rejected CAD steps', () => {
  const skipped = productionWorkflowReturnTargets('待提交样品图', '大货', { needsCadConfirmation: false, needsMold: false, skipLaborConfirmation: true })
  assert.deepEqual(skipped.map((step) => step.status), [])
  const bulk = productionWorkflowReturnTargets('待合同下单', '大货', { createMethod: 'sample_to_bulk' })
  assert.deepEqual(bulk.map((step) => step.status), [])
  assert.deepEqual(productionWorkflowReturnTargets('待确认供应商', '大货', { createMethod: 'sample_to_bulk' }), [])
  assert.deepEqual(productionWorkflowReturnTargets('工费确认中', '样品', { workflowEntry: 'labor' }), [])
  assert.deepEqual(productionWorkflowReturnTargets('待提交CAD', '样品', { cadResult: '重画' }).map((step) => step.status), ['待指派跟单员'])
})

test('real workflow events keep their own actor and time even with later creation events', () => {
  const steps = productionWorkflowSteps('待确认CAD', '样品')
  const assignment = { action: 'production_order.confirm_order', actorName: '业务员', createdAt: '2026-10-24T08:03:00Z' }
  const submission = { action: 'production_order.submit_cad', actorName: '跟单员', createdAt: '2026-10-24T08:04:00Z' }
  const events = [assignment, submission, { action: 'production_order.create_manual', actorName: '创建人', createdAt: '2026-10-24T08:05:00Z' }]
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'handler-assign')!, events), assignment)
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'cad-submit')!, events), submission)
  assert.equal(productionWorkflowStepEvent(steps.find((step) => step.key === 'cad-review')!, events), undefined)
})

test('production step progress distinguishes a current sample upload from completed steps', () => {
  const steps = productionWorkflowSteps('待提交样品图', '样品')
  assert.equal(steps.find((step) => step.key === 'cad-submit')?.state, 'done')
  assert.equal(steps.some((step) => step.key === 'sample-return'), false)
  assert.equal(steps.find((step) => step.key === 'sample-media')?.state, 'current')
  assert.equal(steps.find((step) => step.key === 'sample-review')?.state, 'upcoming')
  assert.match(productionStepDescription('待提交样品图'), /手机.*照片.*视频可选/)
})

test('close review marks the final step as current and approved close completes every step', () => {
  const pending = productionWorkflowSteps('结单待审核', '样品')
  const complete = pending.find((step) => step.key === 'complete')
  assert.equal(complete?.label, '结单待审核')
  assert.equal(complete?.state, 'current')
  assert.equal(pending.filter((step) => step.state === 'upcoming').length, 0)
  assert.match(productionStepDescription('结单待审核'), /结单审核/)

  const closed = productionWorkflowSteps('已结单', '样品')
  assert.equal(closed.find((step) => step.key === 'complete')?.label, '已结单')
  assert.equal(closed.every((step) => step.state === 'done'), true)
  assert.match(productionStepDescription('已结单'), /结单申请结束流程/)
})

test('assigned orders without CAD still show the required CAD steps', () => {
  const direct = productionWorkflowSteps('待确认供应商', '样品', { hasCadImages: false })
  assert.deepEqual(direct.map((step) => step.key), ['handler-assign', 'cad-submit', 'cad-review', 'supplier', 'labor', 'contract', 'sample-media', 'sample-review', 'complete'])
  assert.equal(direct.find((step) => step.key === 'supplier')?.state, 'current')
})

test('orders that do not need CAD hide both CAD workflow steps', () => {
  const steps = productionWorkflowSteps('待确认供应商', '样品', { needsCadConfirmation: false })
  assert.equal(steps.some((step) => step.key === 'cad-submit' || step.key === 'cad-review'), false)
  assert.equal(steps.find((step) => step.key === 'supplier')?.state, 'current')
})

test('orders that do not need product images keep the follower step and directly complete inbound without business review', () => {
  const samplePending = productionWorkflowSteps('待提交样品图', '样品', { needsProductImages: false })
  assert.equal(samplePending.find(step => step.key === 'sample-media')?.label, '跟单直接入库')
  assert.equal(samplePending.find(step => step.key === 'sample-media')?.state, 'current')
  assert.equal(samplePending.some(step => step.key === 'sample-review'), false)

  const sampleLegacyReview = productionWorkflowSteps('待确认样品', '样品', { needsProductImages: false })
  assert.equal(sampleLegacyReview.find(step => step.key === 'sample-media')?.state, 'done')
  assert.equal(sampleLegacyReview.find(step => step.key === 'sample-review')?.label, '业务办理样品结果')
  assert.equal(sampleLegacyReview.find(step => step.key === 'sample-review')?.state, 'current')

  const bulkPending = productionWorkflowSteps('待提交样品图', '大货', { needsProductImages: false })
  assert.equal(bulkPending.find(step => step.key === 'sample-media')?.label, '跟单直接入库')
  assert.equal(bulkPending.find(step => step.key === 'sample-media')?.state, 'current')
  assert.equal(bulkPending.some(step => step.key === 'sample-review'), false)

  const bulkLegacyReview = productionWorkflowSteps('待确认样品', '大货', { needsProductImages: false })
  assert.equal(bulkLegacyReview.find(step => step.key === 'sample-review')?.label, '业务办理大货结果')
  assert.equal(bulkLegacyReview.find(step => step.key === 'sample-review')?.state, 'current')

  const sampleToBulk = productionWorkflowSteps('待提交样品图', '大货', { createMethod: 'sample_to_bulk', sourceNeedsProductImages: false, needsProductImages: false })
  assert.equal(sampleToBulk.find(step => step.key === 'sample-media')?.label, '跟单直接入库')
  assert.equal(sampleToBulk.find(step => step.key === 'sample-review')?.label, '业务确认样品')
  assert.equal(sampleToBulk.find(step => step.key === 'bulk-sample-media')?.label, '跟单直接入库')
  assert.equal(sampleToBulk.find(step => step.key === 'bulk-sample-media')?.state, 'current')
  assert.equal(sampleToBulk.some(step => step.key === 'bulk-sample-review'), false)

  assert.match(productionStepDescription('待提交样品图', '大货', { needsProductImages: false }), /直接入库/)
  assert.match(productionStepDescription('待提交样品图', '样品', { needsProductImages: false }), /直接入库/)
  assert.match(productionStepDescription('待确认模具影像', '大货', { needsProductImages: false }), /直接办理大货入库/)
})

test('sample-to-bulk copies keep the CAD path skipped', () => {
  const bulk = productionWorkflowSteps('待确认供应商', '大货', { createMethod: 'sample_to_bulk', hasCadImages: false, cadResult: '可生产' })
  assert.deepEqual(bulk.map((step) => step.key), ['handler-assign', 'cad-submit', 'cad-review', 'supplier', 'labor', 'contract', 'sample-media', 'sample-review', 'bulk-supplier', 'bulk-labor', 'bulk-contract', 'bulk-sample-media', 'bulk-sample-review', 'bulk-complete'])
  assert.equal(bulk.filter((step) => step.state === 'done').length, 8)
  assert.equal(bulk.find((step) => step.key === 'bulk-supplier')?.state, 'current')
})

test('saved CAD result keeps the completed CAD path visible', () => {
  const withCad = productionWorkflowSteps('待确认供应商', '样品', { cadResult: '可生产' })
  assert.equal(withCad.find((step) => step.key === 'cad-submit')?.state, 'done')
  assert.equal(withCad.find((step) => step.key === 'cad-review')?.state, 'done')
})

test('CAD redo is a warning outcome even though the workflow has returned to CAD submission', () => {
  const steps = productionWorkflowSteps('待提交CAD', '样品', { cadResult: '重画' })
  assert.deepEqual(steps.find((step) => step.key === 'cad-review'), {
    key: 'cad-review', label: '业务确认CAD图', state: 'done', tone: 'warning', marker: 'x',
  })
  assert.equal(steps.find((step) => step.key === 'cad-submit')?.state, 'current')
})

test('CAD audit events keep CAD steps visible even when attachments are unavailable', () => {
  const withHistory = productionWorkflowSteps('待确认供应商', '样品', {
    hasCadImages: false,
    workflowEvents: [{ action: 'production_order.confirm_cad' }],
  })
  assert.equal(withHistory.find((step) => step.key === 'cad-submit')?.state, 'done')
  assert.equal(withHistory.find((step) => step.key === 'cad-review')?.state, 'done')
})

test('labor workflow uses review terminology', () => {
  assert.equal(productionWorkflowSteps('工费确认中', '样品').find((step) => step.key === 'labor')?.label, '等待工费审核')
  assert.equal(productionWorkflowSteps('工费确认中', '样品', { laborStatus: '报价处理' }).find((step) => step.key === 'labor')?.label, '报价处理工费')
  assert.equal(productionWorkflowSteps('工费确认中', '样品', { laborStatus: '退回报价' }).find((step) => step.key === 'labor')?.label, '报价处理工费')
  assert.equal(productionWorkflowSteps('工费确认中', '样品', { laborStatus: '老板审核' }).find((step) => step.key === 'labor')?.label, '老板审核工费')
  assert.match(productionStepDescription('工费确认中'), /工费审核工作台/)
  assert.match(productionStepDescription('待合同下单'), /工费审核已通过/)
})

test('bulk orders continue directly through media and confirmation', () => {
  const bulk = productionWorkflowSteps('待合同下单', '大货')
  assert.equal(bulk.find((step) => step.key === 'contract')?.state, 'current')
  assert.equal(bulk.some((step) => step.key === 'sample-return'), false)
  assert.equal(bulk.find((step) => step.key === 'sample-media')?.label, '跟单提交产品影像')
  assert.equal(bulk.find((step) => step.key === 'sample-review')?.label, '业务确认大货')
  assert.deepEqual(bulk.map((step) => step.key), ['handler-assign', 'cad-submit', 'cad-review', 'supplier', 'labor', 'contract', 'sample-media', 'sample-review', 'complete'])
  assert.match(productionStepDescription('待提交样品图', '大货'), /大货照片.*视频可选/)
  assert.equal(productionStepDescription('待确认样品', '大货'), '查看大货影像并确认入库发货；影像有误时可退回跟单重新提交。')
})

test('bulk image return restarts media submission without a remake decision', () => {
  const events = [
    { action: 'production_order.submit_sample_photos', afterStatus: '待确认样品' },
    { action: 'production_order.confirm_sample', sampleResult: '退回重交影像', afterStatus: '待提交样品图' },
    { action: 'production_order.submit_sample_photos', afterStatus: '待确认样品' },
  ]
  const steps = productionWorkflowSteps('待确认样品', '大货', { workflowEvents: events })
  assert.deepEqual(steps.map((step) => step.key), [
    'handler-assign', 'cad-submit', 'cad-review', 'supplier', 'labor', 'contract',
    'sample-media', 'sample-review', 'sample-media-2', 'sample-review-2', 'complete',
  ])
  assert.equal(steps.some((step) => step.key.startsWith('sample-remake')), false)
  assert.equal(steps.find((step) => step.key === 'sample-review')?.label, '业务确认大货（第1轮）')
  assert.equal(steps.find((step) => step.key === 'sample-review')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'sample-review')?.tone, 'warning')
  assert.equal(steps.find((step) => step.key === 'sample-review')?.marker, 'x')
  assert.equal(steps.find((step) => step.key === 'sample-media-2')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'sample-review-2')?.state, 'current')
})

test('bulk orders needing mold include follower submission then business review', () => {
  const bulk = productionWorkflowSteps('待提交模具影像', '大货', { needsMold: true })
  assert.equal(bulk.find((step) => step.key === 'mold-media')?.state, 'current')
  assert.equal(bulk.find((step) => step.key === 'mold-media')?.label, '跟单提交版种影像')
  assert.equal(bulk.find((step) => step.key === 'mold-review')?.label, '业务确认版种影像')
  assert.equal(bulk.find((step) => step.key === 'sample-media')?.label, '跟单提交产品影像')
})

test('sample-to-bulk appends the mold step after the completed sample flow', () => {
  const bulk = productionWorkflowSteps('待提交模具影像', '大货', { createMethod: 'sample_to_bulk', needsMold: true })
  assert.equal(bulk.length, 16)
  assert.equal(bulk.slice(0, 8).every((step) => step.state === 'done'), true)
  assert.equal(bulk.findIndex((step) => step.key === 'bulk-mold-media'), 11)
  assert.equal(bulk.find((step) => step.key === 'bulk-mold-media')?.state, 'current')
})

test('sample orders never include the bulk mold media step', () => {
  assert.equal(productionWorkflowSteps('待提交样品图', '样品', { needsMold: true }).some((step) => step.key === 'mold-media'), false)
})

test('voids expose a confirmation step', () => {
  const voided = productionWorkflowSteps('待确认作废', '样品', {
    workflowEvents: [{ action: 'production_order.confirm_order' }, { action: 'production_order.submit_cad' }, { action: 'production_order.confirm_cad:作废' }],
  })
  assert.deepEqual(voided.map((step) => step.key), ['handler-assign', 'cad-submit', 'cad-review', 'void'])
  assert.equal(voided.find((step) => step.key === 'handler-assign')?.state, 'done')
  assert.equal(voided.find((step) => step.key === 'cad-submit')?.state, 'done')
  assert.deepEqual(voided.find((step) => step.key === 'cad-review'), {
    key: 'cad-review', label: '业务确认CAD图', state: 'done', tone: 'warning', marker: 'x',
  })
  assert.deepEqual(voided.at(-1), { key: 'void', label: '跟单确认是否作废', state: 'current', tone: 'warning', marker: 'x' })
})

test('a normal CAD confirmation stays successful when a later action voids the order', () => {
  const voided = productionWorkflowSteps('已作废', '样品', {
    workflowEvents: [
      { action: 'production_order.confirm_order' },
      { action: 'production_order.submit_cad' },
      { action: 'production_order.confirm_cad:可生产' },
      { action: 'production_order.void' },
      { action: 'production_order.confirm_void' },
    ],
  })
  assert.deepEqual(voided.find((step) => step.key === 'cad-review'), {
    key: 'cad-review', label: '业务确认CAD图', state: 'done',
  })
})

test('creation alone does not complete CAD or assignment when an order is voided', () => {
  for (const status of ['待确认作废', '已作废']) {
    for (const action of ['production_order.create', 'production_order.create_manual']) {
      const steps = productionWorkflowSteps(status, '样品', { workflowEvents: [{ action }] })
      assert.deepEqual(steps.map((step) => step.key), ['void'])
    }
  }
})

test('voided orders hide later workflow steps and mark the void step with an x', () => {
  const voided = productionWorkflowSteps('已作废', '样品', {
    workflowEvents: [
      { action: 'production_order.confirm_order' },
      { action: 'submit_cad' },
      { action: 'production_order.confirm_cad' },
    ],
  })
  assert.deepEqual(voided.map((step) => step.key), ['handler-assign', 'cad-submit', 'cad-review', 'void'])
  assert.equal(voided.slice(0, 3).every((step) => step.state === 'done'), true)
  assert.deepEqual(voided.at(-1), { key: 'void', label: '已作废', state: 'done', tone: 'danger', marker: 'x' })
})

test('returned orders display 已退货 instead of 已作废 in the terminal workflow step and description', () => {
  const returned = productionWorkflowSteps('已作废', '样品', {
    remakeResult: '确认退货',
    workflowEvents: [
      { action: 'production_order.submit_sample_photos' },
      { action: 'production_order.confirm_sample', sampleResult: '重新做' },
      { action: 'production_order.confirm_remake', remakeResult: '确认退货', afterStatus: '已作废' },
    ],
  })
  assert.deepEqual(returned.at(-1), { key: 'void', label: '已退货', state: 'done', tone: 'danger', marker: 'x' })
  assert.match(productionStepDescription('已作废', '样品', { remakeResult: '确认退货' }), /已确认退货/)
  assert.equal(productionStepDescription('已作废', '样品'), '此生产单已作废。')
})

test('skipping labor removes the labor step from the completed sample flow', () => {
  const steps = productionWorkflowSteps('已完成', '样品', { skipLaborConfirmation: true })
  assert.equal(steps.some((step) => step.key === 'labor'), false)
  assert.equal(steps.length, 8)
})

test('remake uses the follower role and remains the current review step', () => {
  const steps = productionWorkflowSteps('待重新做判断', '样品', { sampleResult: '重新做' })
  assert.deepEqual(steps.find((step) => step.state === 'current'), { key: 'sample-review', label: '跟单确认是否重做', state: 'current', tone: 'warning', marker: 'x' })
  assert.equal(steps.find((step) => step.key === 'sample-media')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'complete')?.state, 'upcoming')
})

test('a remake approval is a warning outcome before new sample media is submitted', () => {
  const steps = productionWorkflowSteps('待提交样品图', '样品', { remakeResult: '可以重新提供样品' })
  assert.deepEqual(steps.find((step) => step.key === 'sample-review'), {
    key: 'sample-review', label: '业务确认样品', state: 'done', tone: 'warning', marker: 'x',
  })
})

test('sample rework expands each media and review cycle in the workflow status', () => {
  const events = [
    { action: 'production_order.submit_sample_photos', afterStatus: '待确认样品' },
    { action: 'production_order.confirm_sample', sampleResult: '重新做', afterStatus: '待重新做判断' },
    { action: 'production_order.confirm_remake', remakeResult: '可以重新提供样品', afterStatus: '待提交样品图' },
    { action: 'production_order.submit_sample_photos', afterStatus: '待确认样品' },
  ]
  const steps = productionWorkflowSteps('待确认样品', '样品', { workflowEvents: events })
  assert.deepEqual(steps.map((step) => step.key), [
    'handler-assign', 'cad-submit', 'cad-review', 'supplier', 'labor', 'contract',
    'sample-media', 'sample-review', 'sample-remake', 'sample-media-2', 'sample-review-2', 'complete',
  ])
  assert.equal(steps.find((step) => step.key === 'sample-review')?.label, '业务确认样品（第1轮）')
  assert.equal(steps.find((step) => step.key === 'sample-media-2')?.label, '跟单提交产品影像（第2轮）')
  assert.equal(steps.find((step) => step.key === 'sample-review-2')?.label, '业务确认样品（第2轮）')
  assert.equal(steps.find((step) => step.key === 'sample-review')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'sample-review')?.label, '业务确认样品（第1轮）')
  assert.equal(steps.find((step) => step.key === 'sample-remake')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'sample-media-2')?.state, 'done')
  assert.equal(steps.find((step) => step.key === 'sample-review-2')?.state, 'current')
})

test('pending remake decision is shown as its own current loop step', () => {
  const steps = productionWorkflowSteps('待重新做判断', '样品', {
    workflowEvents: [
      { action: 'production_order.submit_sample_photos' },
      { action: 'production_order.confirm_sample', sampleResult: '重新做' },
    ],
  })
  assert.equal(steps.find((step) => step.key === 'sample-review')?.state, 'done')
  assert.deepEqual(steps.find((step) => step.key === 'sample-remake'), {
    key: 'sample-remake', label: '跟单确认是否重做', state: 'current', tone: 'warning', marker: 'x',
  })
})
