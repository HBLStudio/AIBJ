import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceColumnHeaderMinWidth, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH } from './WorkspaceListControls'
import {
  contractFieldValue,
  contractFields,
  contractStatusOptions,
  defaultContractColumnOrder,
  defaultContractVisibleFields,
  displayContractLaborType,
  displayContractStatus,
  isWithdrawnContract,
  MAX_CONTRACT_EXPORT_RECORDS,
  mergeContractColumnOrder,
  withdrawnContractAccentClass,
  withdrawnContractCardClass,
  withdrawnContractRowClass,
  withdrawnListRowTone,
  type ContractListRecord,
} from './contractTypes'

test('sizes contract list columns so headers stay on one line', () => {
  for (const field of contractFields) {
    assert.ok(field.width, `${field.label} is missing a width`)
    assert.ok(
      (field.width ?? 0) >= workspaceColumnHeaderMinWidth(field.label),
      `${field.label} width ${field.width} is below header minimum ${workspaceColumnHeaderMinWidth(field.label)}`,
    )
  }
  assert.equal(contractFields.find((field) => field.id === 'ownerConfirmedAt')?.width, Math.max(WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH, workspaceColumnHeaderMinWidth('工费通过时间')))
  assert.equal(contractFields.find((field) => field.id === 'ownerConfirmedAt')?.label, '工费通过时间')
  assert.equal(contractFields.find((field) => field.id === 'exportedAt')?.width, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH)
  assert.equal(contractFields.find((field) => field.id === 'updatedAt')?.width, WORKSPACE_LIST_DATETIME_COLUMN_MIN_WIDTH)
  assert.equal(contractFields.find((field) => field.id === 'exportedAt')?.label, '合同下发时间')
  assert.equal(contractFields.find((field) => field.id === 'quantity')?.label, '下单数量')
  assert.ok((contractFields.find((field) => field.id === 'finalPlateFee')?.width ?? 0) >= workspaceColumnHeaderMinWidth('供应商版费'))
  assert.ok((contractFields.find((field) => field.id === 'finalPrice')?.width ?? 0) >= workspaceColumnHeaderMinWidth('核定工费'))
})

test('inserts newly added contract columns after their default predecessor', () => {
  assert.deepEqual(mergeContractColumnOrder([]), defaultContractColumnOrder)
  const saved = ['image', 'materialStyle', 'laborType', 'quantity', 'finalPrice', 'finalPlateFee', 'contractStatus', 'ownerConfirmedAt', 'updatedAt', 'recordId', 'syncStatus']
  const merged = mergeContractColumnOrder(saved)
  assert.equal(merged[0], 'contractStatus')
  assert.equal(merged.filter((id) => id === 'contractStatus').length, 1)
  assert.equal(merged[merged.indexOf('ownerConfirmedAt') + 1], 'exportedAt')
  assert.equal(merged.indexOf('exportedAt') + 1, merged.indexOf('voidedAt'))
  assert.equal(merged.indexOf('voidedAt') + 1, merged.indexOf('updatedAt'))
  assert.equal(merged.filter((id) => id === 'exportedAt').length, 1)
  for (const id of defaultContractColumnOrder) assert.equal(merged.includes(id), true)
})

test('hides updatedAt and record identity columns by default', () => {
  assert.equal(defaultContractVisibleFields.includes('updatedAt'), false)
  assert.equal(defaultContractVisibleFields.includes('recordId'), false)
  assert.equal(defaultContractVisibleFields.includes('syncStatus'), false)
  assert.deepEqual(
    ['contractStatus', 'image', 'materialStyle', 'sku', 'productionRequirements', 'supplier', 'quoter', 'purchaser', 'laborType', 'quantity', 'finalPrice', 'finalPlateFee', 'sampleFee', 'ownerConfirmedAt', 'exportedAt', 'voidedAt'],
    defaultContractVisibleFields,
  )
  assert.equal(MAX_CONTRACT_EXPORT_RECORDS, 100)
})

test('contractFieldValue reads exportedAt for filters', () => {
  const record = {
    id: 'c-1',
    feishuRecordId: 'rec-1',
    sku: 'SKU',
    quantity: '1',
    productionRequirements: null,
    image: null,
    material: 'S925',
    style: '戒指',
    supplierName: '供应商',
    laborType: '原始工费',
    contractStatus: '已下发',
    quoter: null,
    purchaser: null,
    finalPrice: 1,
    finalPlateFee: null,
    ownerConfirmedAt: '2026-09-08T06:54:00.000Z',
    exportedAt: '2026-09-10T02:16:24.000Z',
    syncStatus: 'synced',
    updatedAt: '2026-09-10T02:16:24.000Z',
  } as ContractListRecord
  assert.equal(contractFieldValue('exportedAt', record), '2026-09-10T02:16:24.000Z')
  assert.equal(contractFieldValue('exportedAt', { ...record, exportedAt: null }), '')
})

test('contract list displays empty labor type as 原始工费 and empty status as 未下发', () => {
  assert.equal(displayContractLaborType(null), '原始工费')
  assert.equal(displayContractLaborType(''), '原始工费')
  assert.equal(displayContractLaborType('更新工费'), '更新工费')
  assert.equal(displayContractStatus(null), '待下发')
  assert.equal(displayContractStatus('已下发'), '已下发')
  assert.equal(displayContractStatus('已变更'), '变更待下发')
  assert.equal(displayContractStatus('已变更已下发'), '变更已重发')
  assert.equal(displayContractStatus('已撤回'), '待提交变更')
  assert.equal(displayContractStatus('撤回工费审核'), '待提交变更')
  assert.deepEqual(contractStatusOptions, ['待下发', '已下发', '变更待下发', '变更已重发', '待提交变更', '已作废'])
  assert.equal(displayContractStatus('已作废'), '已作废')
  assert.equal(isWithdrawnContract('已撤回'), true)
  assert.equal(isWithdrawnContract(' 已撤回 '), true)
  assert.equal(isWithdrawnContract('未下发'), false)
  assert.equal(isWithdrawnContract(null), false)
  assert.match(withdrawnContractRowClass, /#fffaf3/)
  assert.match(withdrawnContractAccentClass, /#c9a84c/)
  assert.match(withdrawnContractCardClass, /#c9a84c/)
  assert.match(withdrawnListRowTone({ withdrawn: true, selected: false }).row, /#fffaf3/)
  assert.match(withdrawnListRowTone({ withdrawn: true, selected: true }).row, /bg-brand-surface/)
  assert.equal(withdrawnListRowTone({ withdrawn: false, selected: false }).row.includes('fffaf3'), false)
})
