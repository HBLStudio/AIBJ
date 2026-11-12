import type { QuoteScope } from './quote-access.js'

const identityKeys = new Set([
  'supplier', 'suppliername', 'supplierid', 'supplierunionid', 'suppliercontact', 'supplierphone', 'supplieraddress',
  '供应商', '供应商名称', '供应商编号', '供应商id', '供应商联系人', '供应商电话', '供应商地址',
])

// Filter outgoing copies only. Stored reference snapshots remain complete for
// pricing and for authorized quotation staff. Free-text notes keep their rules.
function withoutSupplierIdentity(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutSupplierIdentity)
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).flatMap(([key, child]) =>
    identityKeys.has(key.replace(/[\s_-]/g, '').toLowerCase()) ? [] : [[key, withoutSupplierIdentity(child)]]))
}

export function quoteResponseForScope<T>(value: T, scope: Pick<QuoteScope, 'hasSalesRole' | 'hasQuoterRole' | 'isSuperAdmin'>): T {
  return scope.hasSalesRole && !scope.hasQuoterRole && !scope.isSuperAdmin ? withoutSupplierIdentity(value) as T : value
}
