import assert from 'node:assert/strict'
import test from 'node:test'
import { isProductionGridPaste, planProductionCellPaste } from './productionTableClipboard'
import type { ProductionCellRange } from './productionCellSelection'
import type { ProductionTableAccess } from './productionTableEditing'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const access: ProductionTableAccess = { unionId: 'sales', roleCodes: ['sales'], permissions: { createManual: false, editSalesFields: true, editFollowerFields: false, actions: ['confirm_order'] } }
const row = (id: string, extra: Partial<ProductionListRecord> = {}) => ({ id, status: '待指派跟单员', orderType: '大货', sku: id, businessSku: id, salesperson: { unionId: 'sales', name: '业务' }, urgency: '紧急', orderQuantity: '25', remark: '原备注', voided: false, complete: false, ...extra }) as ProductionListRecord
const range: ProductionCellRange = { anchor: { row: 'one', field: 'urgency' }, focus: { row: 'one', field: 'urgency' } }

test('Excel rows route to grid paste while ordinary multiline prose remains inside a text area', () => {
  assert.equal(isProductionGridPaste('11\r\n22\r\n', '', false), true)
  assert.equal(isProductionGridPaste('first\tsecond', '', false), true)
  assert.equal(isProductionGridPaste('第一行\n第二行', '', true), false)
  assert.equal(isProductionGridPaste('第一行\r\n第二行', '<html><table><tr><td>第一行</td></tr></table></html>', true), true)
  assert.equal(isProductionGridPaste('11', '', false), false)
})

test('production paste plans a TSV rectangle without changing source records', () => {
  const records = [row('one'), row('two')]
  const plan = planProductionCellPaste(range, records, ['urgency', 'orderQuantity'], '正常交期\t0\n正常交期\t12', access)!
  assert.deepEqual(plan.targets.map(({ record, field, value }) => [record.id, field, value]), [['one', 'urgency', '正常交期'], ['one', 'orderQuantity', '0'], ['two', 'urgency', '正常交期'], ['two', 'orderQuantity', '12']])
  assert.equal(records[0]!.orderQuantity, '25')
})

test('production paste skips read-only records and cells outside the current page', () => {
  const records = [row('one'), row('two', { status: '待提交CAD' })]
  const plan = planProductionCellPaste(range, records, ['urgency'], '正常交期\n正常交期\n正常交期', access)!
  assert.equal(plan.targets.length, 1)
  assert.equal(plan.skipped, 2)
})

test('production paste validates the whole plan before staging any cell', () => {
  assert.throws(() => planProductionCellPaste(range, [row('one'), row('two')], ['urgency', 'orderQuantity'], '正常交期\t10\n紧急\t-1', access), /第 2 行「下单数量」/)
  assert.throws(() => planProductionCellPaste(range, [row('one')], ['urgency'], '未知选项', access), /有效选项/)
})

test('production paste preserves multiline text and allows clearing optional text', () => {
  const textRange = { anchor: { row: 'one', field: 'remark' }, focus: { row: 'one', field: 'remark' } }
  assert.equal(planProductionCellPaste(textRange, [row('one')], ['remark'], '"第一行\n第二行"', access)!.targets[0]!.value, '第一行\n第二行')
  assert.equal(planProductionCellPaste(textRange, [row('one')], ['remark'], '', access)!.targets[0]!.value, '')
})

test('text cells remain writable when WPS adds an image preview to the same clipboard cell', () => {
  const mabangRange = { anchor: { row: 'one', field: 'mabangOrder' }, focus: { row: 'one', field: 'mabangOrder' } }
  const plan = planProductionCellPaste(mabangRange, [row('one'), row('two'), row('three')], ['mabangOrder'], {
    cells: [['100'], ['测试'], ['....']],
    images: [{ row: 0, column: 0, files: [new File(['bitmap'], '区域预览.png', { type: 'image/png' })] }],
  }, access)!
  assert.deepEqual(plan.targets.map((target) => target.value), ['100', '测试', '....'])
  assert.equal(plan.skipped, 0)
})

test('image-only paste into a text field reports the unsupported image instead of a misleading edit explanation', () => {
  const mabangRange = { anchor: { row: 'one', field: 'mabangOrder' }, focus: { row: 'one', field: 'mabangOrder' } }
  const plan = planProductionCellPaste(mabangRange, [row('one')], ['mabangOrder'], {
    cells: [['']],
    images: [{ row: 0, column: 0, files: [new File(['bitmap'], '图片.png', { type: 'image/png' })] }],
  }, access)!
  assert.equal(plan.targets.length, 0)
  assert.equal(plan.issues[0]!.reason, '当前字段「马帮单号」不支持图片粘贴；请将图片粘贴到附件字段，或复制文字。')
})

test('production paste resolves displayed person names and enforces the row limit', () => {
  const peopleAccess = { ...access, choices: { handlers: [{ unionId: 'new', name: '新跟单员' }], quoters: [], suppliers: [] } }
  const personRange = { anchor: { row: 'one', field: 'handler' }, focus: { row: 'one', field: 'handler' } }
  assert.equal(planProductionCellPaste(personRange, [row('one')], ['handler'], '新跟单员', peopleAccess)!.targets[0]!.value, 'new')
  assert.throws(() => planProductionCellPaste(range, [row('one')], ['urgency'], Array(201).fill('紧急').join('\n'), access), /最多粘贴 200 行/)
})

test('production paste compares against the displayed draft so pasting the original value can undo it', () => {
  const plan = planProductionCellPaste(range, [row('one')], ['urgency'], '紧急', access, () => '正常交期')!
  assert.equal(plan.unchanged, 0)
  assert.equal(plan.targets[0]!.value, '紧急')
})

test('paste issues identify source coordinates, protected targets and page or column overflow', () => {
  const records = [row('one'), row('two', { status: '待提交CAD' })]
  const plan = planProductionCellPaste(range, records, ['urgency'], '正常交期\t1\n正常交期\t2\n正常交期', access)!
  assert.equal(plan.issues.length, 5)
  assert.deepEqual(plan.issues[0], { sourceRow: 1, sourceColumn: 2, targetRow: 1, recordLabel: 'one', fieldLabel: '可见列外', reason: '超出当前可见列' })
  assert.match(plan.issues[1]!.reason, /只读/)
  assert.equal(plan.issues[1]!.sourceRow, 2)
  assert.match(plan.issues.at(-1)!.reason, /超出当前页/)
})

test('alias conflicts are reported before staging and large clipboard payloads are bounded', () => {
  const plan = planProductionCellPaste(range, [row('one')], ['urgency'], '正常交期', access, undefined, () => true)!
  assert.equal(plan.targets.length, 0)
  assert.match(plan.issues[0]!.reason, /其他列已有未保存修改/)
  assert.throws(() => planProductionCellPaste(range, [row('one')], ['urgency'], Array(10001).fill('紧急').join('\t'), access), /10000 个单元格/)
})

test('one clipboard cell fills every cell of the selected rectangle, including a reversed selection', () => {
  const records = Array.from({ length: 10 }, (_, index) => row(String(index)))
  const selected = { anchor: { row: '9', field: 'remark' }, focus: { row: '0', field: 'productionRequirements' } }
  const plan = planProductionCellPaste(selected, records, ['productionRequirements', 'remark'], '00123456789012345678', access)!
  assert.equal(plan.targets.length, 20)
  assert.ok(plan.targets.every((target) => target.value === '00123456789012345678'))
  assert.deepEqual(plan.range, { anchor: selected.focus, focus: selected.anchor })
})

test('single value fill retains readonly positions and validates every destination before staging', () => {
  const records = [row('one'), row('two')]
  const selected = { anchor: { row: 'one', field: 'remark' }, focus: { row: 'two', field: 'orderQuantity' } }
  const plan = planProductionCellPaste(selected, records, ['remark', 'status', 'orderQuantity'], '0', access)!
  assert.equal(plan.targets.length, 4)
  assert.equal(plan.skipped, 2)
  assert.deepEqual(plan.targets.map((target) => target.field), ['remark', 'orderQuantity', 'remark', 'orderQuantity'])
  assert.throws(() => planProductionCellPaste(selected, records, ['remark', 'status', 'orderQuantity'], '', access), /下单数量不能为空/ )
})

test('all numeric integer notations reject unsafe precision while text identifiers remain strings', () => {
  const records = [row('one')]
  const numeric = { anchor: { row: 'one', field: 'orderQuantity' }, focus: { row: 'one', field: 'orderQuantity' } }
  for (const value of ['9007199254740993', '9007199254740993.0', '9e17']) assert.throws(() => planProductionCellPaste(numeric, records, ['orderQuantity'], value, access), /安全整数/)
  const text = { anchor: { row: 'one', field: 'remark' }, focus: { row: 'one', field: 'remark' } }
  assert.equal(planProductionCellPaste(text, records, ['remark'], '123456789012345678', access)!.targets[0]!.value, '123456789012345678')
})
