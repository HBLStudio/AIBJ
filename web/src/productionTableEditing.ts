import { productionFieldById, productionFieldValue, type ProductionListRecord, type ProductionListResponse } from './productionWorkspaceTypes'
import { productionFollowerCanEditAssignmentField, productionFollowerCanEditDetailField } from '../../shared/production-field-editing'
import { productionSalesEditableFields, productionAssignmentEditableFields } from './productionColumnOwnership'
import { productionRecordAccess } from './productionRecordAccess'
import { productionDesignSyncedFields } from '../../shared/production-design-sync'
import { workspaceStatusText } from './workspaceStatusColumn'
import { productionProductImagesChoiceEditable } from '../../shared/production-order-workflow'

const followerLockedTableStatuses = new Set(['', '待指派跟单员', '待确认作废', '结单待审核', '已完成', '已结单', '已作废', '退货'])

export type ProductionTableAccess = { permissions: ProductionListResponse['permissions']; roleCodes: string[]; unionId?: string | null; choices?: ProductionTableChoices }
export type ProductionTableChoices = { handlers: Array<{ unionId: string; name: string; avatarUrl?: string | null }>; quoters: Array<{ unionId: string; name: string; avatarUrl?: string | null }>; suppliers: Array<{ name: string; purchaserUnionId: string; purchaserName: string }> }
export type ProductionCellEditor = { key: string; kind: 'text' | 'number' | 'textarea' | 'select'; endpoint: 'details' | 'assignment' | 'handler' | 'supplier'; options?: string[]; optionLabels?: Record<string, string>; maxLength?: number; allowEmpty?: boolean }

export function productionCellEditor(field: string, record: ProductionListRecord, access: ProductionTableAccess): ProductionCellEditor | null {
  if (field === 'sku') return null
  if (record.finalConfirmationFromCad && field === 'finalConfirmationImages') return null
  if (record.designSourceSync && productionDesignSyncedFields.has(field)) return null
  const ability = productionRecordAccess(record, access)
  const sameOwnerFollower = ability.sameOwner
  const workspaceEditor = ability.workspaceEditor
  const followerInProgress = ability.follower && !record.voided && !record.complete && !followerLockedTableStatuses.has(record.status)
  if (field === 'mabangOrder') return ability.sales || followerInProgress || (ability.follower && (workspaceEditor || sameOwnerFollower))
    ? { key: 'mabangOrder', kind: 'text', endpoint: 'details', maxLength: 200 } : null
  if (!workspaceEditor && !sameOwnerFollower && (record.voided || record.complete)) return null
  const sales = ability.sales && (workspaceEditor || sameOwnerFollower || record.status === '待指派跟单员')
  const follow = ability.follower && (workspaceEditor || sameOwnerFollower || followerInProgress)
  const target = field
  if (target === 'handler') {
    if (!sales || !workspaceEditor && ((!sameOwnerFollower && record.status !== '待指派跟单员') || !ability.actions.includes('confirm_order'))) return null
    const people = access.choices?.handlers ?? []
    return { key: 'handlerId', kind: 'select', endpoint: 'handler', allowEmpty: true, options: people.map((person) => person.unionId), optionLabels: Object.fromEntries(people.map((person) => [person.unionId, person.name])) }
  }
  if (target === 'supplier') {
    if (record.relatedQuoteAmbiguous || (record.orderStatus && record.orderStatus !== '未下发') || !follow) return null
    return { key: 'supplier', kind: 'select', endpoint: 'supplier', options: access.choices?.suppliers.map((item) => item.name) ?? [] }
  }
  if (target === 'quoter') {
    if (record.relatedQuoteAmbiguous || record.orderStatus || !follow || !workspaceEditor && ((!sameOwnerFollower && record.status !== '待确认供应商') || !ability.actions.includes('confirm_supplier'))) return null
    const people = access.choices?.quoters ?? []
    return { key: 'quoterUnionId', kind: 'select', endpoint: 'supplier', allowEmpty: true, options: people.map((person) => person.unionId), optionLabels: Object.fromEntries(people.map((person) => [person.unionId, person.name])) }
  }
  if (target === 'laborFlow') {
    if (record.relatedQuoteAmbiguous || record.orderStatus || !follow || !workspaceEditor && ((!sameOwnerFollower && record.status !== '待确认供应商') || !ability.actions.includes('confirm_supplier'))) return null
    return { key: 'needLaborConfirmation', kind: 'select', endpoint: 'supplier', options: ['是', '否'] }
  }
  if (target === 'followerRequirements') return follow ? { key: target, kind: 'textarea', endpoint: 'details', maxLength: 8000 } : null
  const assignment = productionAssignmentEditableFields.has(target)
  const followerContractAssignment = follow && productionFollowerCanEditAssignmentField(target)
  const followerContractDetail = follow && productionFollowerCanEditDetailField(target)
  if (assignment) {
    const salesAssignmentAllowed = sales && (workspaceEditor || ((sameOwnerFollower || record.status === '待指派跟单员') && ability.actions.includes('confirm_order')))
    if (!salesAssignmentAllowed && !followerContractAssignment) return null
    if (target === 'needsMold' && record.orderType !== '大货') return null
    if (target === 'needsProductImages' && (record.orderType === '串珠款' || !productionProductImagesChoiceEditable(record.status))) return null
  } else if (target === 'followerSku') {
    if (!follow) return null
  } else if (!followerContractDetail && (!sales || !productionSalesEditableFields.has(target))) {
    return null
  }
  const definition = productionFieldById.get(target)
  if (!definition) return null
  const kind = ['productionRequirements', 'quoteDetails', 'remark'].includes(target) ? 'textarea' : definition.options ? 'select' : definition.type === 'number' ? 'number' : 'text'
  return { key: target === 'businessSku' ? 'sku' : target, kind, endpoint: assignment ? 'assignment' : 'details', options: definition.options, maxLength: kind === 'textarea' ? 8000 : kind === 'text' ? 200 : undefined }
}

export function productionCellInputValue(field: string, record: ProductionListRecord) {
  if (field === 'handler' || field === 'quoter') return record[field]?.unionId ?? ''
  if (field === 'status') return workspaceStatusText(productionFieldValue(field, record), record.relatedQuoteAmbiguous ? '关联工费记录不唯一' : record.orderStatus)
  return productionFieldValue(field, record)
}

export function productionCellPatch(editor: ProductionCellEditor, raw: string) {
  const value = raw.trim()
  if (editor.maxLength && value.length > editor.maxLength) throw new Error('最多填写 ' + editor.maxLength + ' 个字符。')
  if (editor.kind === 'number' && value !== '' && (!Number.isFinite(Number(value)) || Number(value) < 0)) throw new Error('请输入不小于 0 的有效数字。')
  if (editor.kind === 'select' && !(editor.allowEmpty && value === '') && !editor.options?.includes(value)) throw new Error('请选择一个有效选项。')
  if (editor.key === 'orderQuantity' && value === '') throw new Error('下单数量不能为空；可以填写 0。')
  const converted = editor.allowEmpty && value === '' ? null : editor.key === 'needsCadConfirmation' || editor.key === 'needsProductImages' || editor.key === 'needsMold' || editor.key === 'needLaborConfirmation' ? value === '是' : editor.key === 'orderQuantity' ? Number(value) : value
  return { ...(editor.endpoint === 'assignment' ? { inline: true } : {}), [editor.key]: converted }
}
