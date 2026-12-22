import assert from 'node:assert/strict'
import test from 'node:test'
import { productionStatusDisplayLabel } from '../../shared/production-workspace-views'
import { productionColumnHelpSummary } from './productionColumnHelpSummary'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import { productionFields, type ProductionListRecord } from './productionWorkspaceTypes'

test('every field has short meaning and structured owner/stage information', () => {
  for (const field of productionFields) {
    const help = productionColumnHelpSummary(field.id)!
    assert.ok(help, field.label)
    assert.ok(help.meaning.length <= 45, field.label + ': concise meaning')
    assert.ok(help.editors.length)
    assert.ok(help.stages.length)
    assert.equal(help.stages.length, 1)
    assert.equal(help.stages[0].label, undefined)
    for (const stage of help.stages) assert.ok(stage.states.length <= 3)
    if (help.owner === 'readonly') {
      assert.deepEqual(help.editors, ['双方均不可编辑'])
      assert.deepEqual(help.stages, [{ states: ['所有状态均只读'] }])
    }
  }
  assert.equal(productionColumnHelpSummary('unknown'), null)
})

test('displayed common stage badges match real editors for owners and administrators', () => {
  const statuses = [...productionFields.find((field) => field.id === 'status')!.options!, '已完成', '已作废']
  for (const field of productionFields) for (const kind of ['owner', 'admin']) for (const status of statuses) {
    const help = productionColumnHelpSummary(field.id)!
    const record = {
      status, orderType: '大货', complete: status === '已完成', voided: ['退货', '作废', '已作废'].includes(status),
      salesperson: { unionId: 'sales' },
      handler: { unionId: 'follower' },
    } as ProductionListRecord
    const access = (role: string, actor: string): ProductionTableAccess => ({
      unionId: actor,
      roleCodes: [role],
      permissions: { createManual: false, editSalesFields: true, editFollowerFields: true, actions: ['confirm_order', 'confirm_supplier'] },
    })
    const editable = (current: ProductionTableAccess) => Boolean(productionCellEditor(field.id, record, current) || productionTableUploadSlot(field.id, record, current))
    const stage = help.stages[0]
    const regularInProgress = !record.complete && !record.voided && !['待指派跟单员', '待确认作废', '结单待审核', '已结单', ''].includes(status)
    const beforeLabor = ['待提交CAD', '待确认CAD', '待确认供应商', '待跟单填写SKU'].includes(status)
    const displayed = help.owner !== 'readonly' && (
      stage.states.includes('全部状态（含结束）')
      || regularInProgress && stage.states.includes('进行中（除结束）')
      || beforeLabor && stage.states.includes('提交工费审核前')
      || stage.states.includes(productionStatusDisplayLabel(status))
    )
    const actual = field.id === 'aiGeneratedSku' || (kind === 'admin'
      ? editable(access('super_admin', 'admin'))
      : editable(access('sales', 'sales')) || editable(access('order_follower', 'follower')))
    assert.equal(displayed, actual, `${field.label}:${kind}:${status}`)
  }
})

test('special restrictions stay visible without long permission prose', () => {
  assert.deepEqual(productionColumnHelpSummary('supplier')!.conditions, ['无关联合同', '关联工费无冲突'])
  assert.deepEqual(productionColumnHelpSummary('needsMold')!.conditions, ['仅大货'])
  for (const field of ['mabangOrder', 'finalConfirmationImages']) assert.deepEqual(productionColumnHelpSummary(field)!.stages, [{ states: ['全部状态（含结束）'] }])
})

test('an authorized workspace editor sees all-stage field guidance while source-only fields remain read-only', () => {
  for (const field of ['businessSku', 'followerRequirements', 'mabangOrder', 'supplier']) {
    const help = productionColumnHelpSummary(field, true)!
    assert.deepEqual(help.editors, ['可编辑'])
    assert.deepEqual(help.stages, [{ states: ['全部状态（含结束）'] }])
    assert.match(help.permission!, /生产数据.*编辑范围/)
  }
  assert.deepEqual(productionColumnHelpSummary('followerRequirements', true)!.conditions, ['设计开发同步单只读'])
  assert.deepEqual(productionColumnHelpSummary('createdAt', true)!.stages, [{ states: ['所有状态均只读'] }])
})
