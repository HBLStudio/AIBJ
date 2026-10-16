import type { Column, GroupKey } from './quote-detail-model'

const SALES_DETAIL_GROUPS = new Set(['链条明细', '配件明细', '石头明细', '珍珠费'])

const SALES_EDITABLE_KEYS: Record<string, ReadonlySet<string>> = {
  链条明细: new Set(['unit', 'length']),
  配件明细: new Set(['quantity']),
  珍珠费: new Set(['unit', 'quantity', 'length']),
  石头明细: new Set(['unit', 'quantity']),
}

export function isSalesQuoteView(roles: string[]) {
  return roles.includes('sales') && !roles.includes('super_admin') && !roles.includes('quoter')
}

export function isQuoterQuoteView(roles: string[]) {
  return roles.includes('quoter') && !roles.includes('super_admin')
}

export function salesDetailGroups(groups: readonly GroupKey[]): GroupKey[] {
  return groups.filter((group) => SALES_DETAIL_GROUPS.has(group))
}

export function salesColumns(group: string, columns: Column[]) {
  const editableKeys = SALES_EDITABLE_KEYS[group]
  return columns.map((column) => ({
    ...column,
    editable: Boolean(editableKeys?.has(column.key) && column.editable),
  }))
}
