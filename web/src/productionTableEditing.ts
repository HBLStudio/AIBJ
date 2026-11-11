import { hasProductionFollowerRole } from '../../shared/production-following'
import { productionFieldById, productionFieldValue, type ProductionListRecord, type ProductionListResponse } from './productionWorkspaceTypes'
import { productionFollowerFieldsEditableBeforeLabor, productionMabangNumberEditable } from '../../shared/production-field-editing'

export type ProductionTableAccess = { permissions: ProductionListResponse['permissions']; roleCodes: string[]; unionId?: string | null; choices?: ProductionTableChoices }
export type ProductionTableChoices = { handlers: Array<{ unionId: string; name: string; avatarUrl?: string | null }>; quoters: Array<{ unionId: string; name: string; avatarUrl?: string | null }>; suppliers: Array<{ name: string; purchaserUnionId: string; purchaserName: string }> }
export type ProductionCellEditor = { key: string; kind: 'text' | 'number' | 'textarea' | 'select'; endpoint: 'details' | 'assignment' | 'handler' | 'supplier'; options?: string[]; optionLabels?: Record<string, string>; maxLength?: number; allowEmpty?: boolean }
const salesFields = new Set(['style', 'material', 'gramWeight', 'castingWeight', 'businessSku', 'mabangOrder', 'productionRequirements', 'expectedQuantity', 'salePrice', 'saleCurrency', 'customerVersionFee', 'quoteDetails', 'remark'])
const assignmentFields = new Set(['orderType', 'urgency', 'orderQuantity', 'needsCadConfirmation', 'needsMold'])

export function productionCellEditor(field: string, record: ProductionListRecord, access: ProductionTableAccess): ProductionCellEditor | null {
  const admin = access.roleCodes.includes('super_admin')
  const owner = Boolean(access.unionId && record.salesperson?.unionId === access.unionId && access.roleCodes.some((role) => ['sales', 'design_dev', 'quoter'].includes(role)))
  if (field === 'mabangOrder') return productionMabangNumberEditable({ salesPolicy: Boolean(access.permissions?.editSalesFields), isSuperAdmin: admin, isSalesOwner: owner })
    ? { key: 'mabangOrder', kind: 'text', endpoint: 'details', maxLength: 200 } : null
  if (record.voided || record.complete) return null
  const follower = Boolean(access.unionId && record.handler?.unionId === access.unionId && hasProductionFollowerRole(access.roleCodes))
  const sales = access.permissions?.editSalesFields && (admin || (owner && record.status === '待指派跟单员'))
  const follow = access.permissions?.editFollowerFields && (admin || (follower && productionFollowerFieldsEditableBeforeLabor(record.status)))
  const target = field === 'sku' ? record.followerSku ? 'followerSku' : 'businessSku' : field
  if (target === 'handler') {
    if (!sales || record.status !== '待指派跟单员' || !access.permissions?.actions.includes('confirm_order')) return null
    const people = access.choices?.handlers ?? []
    return { key: 'handlerId', kind: 'select', endpoint: 'handler', allowEmpty: true, options: people.map((person) => person.unionId), optionLabels: Object.fromEntries(people.map((person) => [person.unionId, person.name])) }
  }
  if (target === 'supplier' || target === 'quoter') {
    if (record.relatedQuoteAmbiguous || record.orderStatus || !follow || record.status !== '待确认供应商' || !access.permissions?.actions.includes('confirm_supplier')) return null
    const people = access.choices?.quoters ?? []
    return target === 'supplier'
      ? { key: 'supplier', kind: 'select', endpoint: 'supplier', options: access.choices?.suppliers.map((item) => item.name) ?? [] }
      : { key: 'quoterUnionId', kind: 'select', endpoint: 'supplier', allowEmpty: true, options: people.map((person) => person.unionId), optionLabels: Object.fromEntries(people.map((person) => [person.unionId, person.name])) }
  }
  if (target === 'laborFlow') {
    if (record.relatedQuoteAmbiguous || record.orderStatus || !follow || record.status !== '待确认供应商' || !access.permissions?.actions.includes('confirm_supplier')) return null
    return { key: 'needLaborConfirmation', kind: 'select', endpoint: 'supplier', options: ['是', '否'] }
  }
  if (target === 'followerRequirements') return follow ? { key: target, kind: 'textarea', endpoint: 'details', maxLength: 8000 } : null
  const assignment = assignmentFields.has(target)
  if (assignment) {
    if (!sales || record.status !== '待指派跟单员' || !access.permissions?.actions.includes('confirm_order')) return null
    if (target === 'needsMold' && record.orderType !== '大货') return null
  } else if (target === 'followerSku' ? !follow : !sales || !salesFields.has(target)) return null
  const definition = productionFieldById.get(target)
  if (!definition) return null
  const kind = ['productionRequirements', 'quoteDetails', 'remark'].includes(target) ? 'textarea' : definition.options ? 'select' : definition.type === 'number' ? 'number' : 'text'
  return { key: target === 'businessSku' ? 'sku' : target, kind, endpoint: assignment ? 'assignment' : 'details', options: definition.options, maxLength: kind === 'textarea' ? 8000 : kind === 'text' ? 200 : undefined }
}

export function productionCellInputValue(field: string, record: ProductionListRecord) {
  if (field === 'handler' || field === 'quoter') return record[field]?.unionId ?? ''
  // The visible SKU always edits the responsibility field it currently displays.
  return productionFieldValue(field === 'sku' ? record.followerSku ? 'followerSku' : 'businessSku' : field, record) || (field === 'sku' ? record.sku ?? '' : '')
}

export function productionCellPatch(editor: ProductionCellEditor, raw: string) {
  const value = raw.trim()
  if (editor.maxLength && value.length > editor.maxLength) throw new Error('最多填写 ' + editor.maxLength + ' 个字符。')
  if (editor.kind === 'number' && value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0)) throw new Error('请输入不小于 0 的有效数字。')
  if (editor.kind === 'select' && !(editor.allowEmpty && value === '') && !editor.options?.includes(value)) throw new Error('请选择一个有效选项。')
  if (editor.key === 'orderQuantity' && value === '') throw new Error('下单数量不能为空；可以填写 0。')
  const converted = editor.allowEmpty && value === '' ? null : editor.key === 'needsCadConfirmation' || editor.key === 'needsMold' || editor.key === 'needLaborConfirmation' ? value === '是' : editor.key === 'orderQuantity' ? Number(value) : value
  return { ...(editor.endpoint === 'assignment' ? { inline: true } : {}), [editor.key]: converted }
}
