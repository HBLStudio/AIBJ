import { productionFieldById, productionFieldValue, type ProductionListRecord, type ProductionListResponse } from './productionWorkspaceTypes'
import { productionFollowerFieldsEditableBeforeLabor, productionReturnedSupplierDraftEditable } from '../../shared/production-field-editing'
import { productionSalesEditableFields, productionAssignmentEditableFields } from './productionColumnOwnership'
import { productionRecordAccess } from './productionRecordAccess'
import { productionDesignSyncedFields } from '../../shared/production-design-sync'
import { workspaceStatusText } from './workspaceStatusColumn'
import { productionProductImagesChoiceEditable } from '../../shared/production-order-workflow'

export type ProductionTableAccess = { permissions: ProductionListResponse['permissions']; roleCodes: string[]; unionId?: string | null; choices?: ProductionTableChoices; lockedCells?: ReadonlySet<string> }
export type ProductionTableChoices = { handlers: Array<{ unionId: string; name: string; avatarUrl?: string | null }>; quoters: Array<{ unionId: string; name: string; avatarUrl?: string | null }>; suppliers: Array<{ name: string; purchaserUnionId: string; purchaserName: string }> }
export type ProductionCellEditor = { key: string; kind: 'text' | 'number' | 'textarea' | 'select'; endpoint: 'details' | 'assignment' | 'handler' | 'supplier'; options?: string[]; optionLabels?: Record<string, string>; maxLength?: number; allowEmpty?: boolean }

export function productionCellEditor(field: string, record: ProductionListRecord, access: ProductionTableAccess): ProductionCellEditor | null {
  if (access.lockedCells?.has(record.id + ':' + field)) return null
  if (field === 'sku') return null
  if (record.finalConfirmationFromCad && field === 'finalConfirmationImages') return null
  if (record.designSourceSync && productionDesignSyncedFields.has(field)) return null
  const ability = productionRecordAccess(record, access)
  if (field === 'mabangOrder') return ability.sales
    ? { key: 'mabangOrder', kind: 'text', endpoint: 'details', maxLength: 200 } : null
  const sameOwnerFollower = ability.sameOwner
  const workspaceEditor = ability.workspaceEditor
  if (!workspaceEditor && !sameOwnerFollower && (record.voided || record.complete)) return null
  const sales = ability.sales && (workspaceEditor || sameOwnerFollower || record.status === '待指派跟单员')
  const follow = ability.follower && (workspaceEditor || sameOwnerFollower || productionFollowerFieldsEditableBeforeLabor(record.status))
  const target = field
  if (target === 'handler') {
    if (!sales || !workspaceEditor && ((!sameOwnerFollower && record.status !== '待指派跟单员') || !ability.actions.includes('confirm_order'))) return null
    const people = access.choices?.handlers ?? []
    return { key: 'handlerId', kind: 'select', endpoint: 'handler', allowEmpty: true, options: people.map((person) => person.unionId), optionLabels: Object.fromEntries(people.map((person) => [person.unionId, person.name])) }
  }
  if (target === 'supplier' || target === 'quoter') {
    const returnedSupplierEditable = target === 'supplier' && record.status === '待确认供应商' && productionReturnedSupplierDraftEditable({
      ...record, workflowStatus: record.underlyingWorkflowStatus ?? record.status, contractStatus: record.orderStatus,
    })
    const linked = Boolean(record.hasLinkedQuote || record.orderStatus || record.contractReturnPending)
    if (record.relatedQuoteAmbiguous || record.supplierDraftLinkConflict || (linked && !returnedSupplierEditable) || !follow || (!workspaceEditor && ((!sameOwnerFollower && record.status !== '待确认供应商') || !ability.actions.includes('confirm_supplier')))) return null
    const people = access.choices?.quoters ?? []
    return target === 'supplier'
      ? { key: 'supplier', kind: 'select', endpoint: 'supplier', options: access.choices?.suppliers.map((item) => item.name) ?? [] }
      : { key: 'quoterUnionId', kind: 'select', endpoint: 'supplier', allowEmpty: true, options: people.map((person) => person.unionId), optionLabels: Object.fromEntries(people.map((person) => [person.unionId, person.name])) }
  }
  if (target === 'laborFlow') {
    if (record.relatedQuoteAmbiguous || record.hasLinkedQuote || record.orderStatus || record.contractReturnPending || !follow || !workspaceEditor && ((!sameOwnerFollower && record.status !== '待确认供应商') || !ability.actions.includes('confirm_supplier'))) return null
    return { key: 'needLaborConfirmation', kind: 'select', endpoint: 'supplier', options: ['是', '否'] }
  }
  if (target === 'followerRequirements' || target === 'aiGeneratedSku') return follow ? { key: target, kind: 'textarea', endpoint: 'details', maxLength: 8000 } : null
  const assignment = productionAssignmentEditableFields.has(target)
  if (assignment) {
    if (!sales || !workspaceEditor && ((!sameOwnerFollower && record.status !== '待指派跟单员') || !ability.actions.includes('confirm_order'))) return null
    if (target === 'needsMold' && record.orderType !== '大货') return null
    if (target === 'needsProductImages' && (record.orderType === '串珠款' || !productionProductImagesChoiceEditable(record.status))) return null
  } else if (target === 'followerSku' ? !follow : !sales || !productionSalesEditableFields.has(target)) return null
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
