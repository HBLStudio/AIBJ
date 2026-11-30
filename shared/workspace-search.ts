export type WorkspaceSearchModule = 'quotation' | 'production' | 'labor' | 'contract'

export type SearchScopeOption = {
  value: string
  label: string
  /** Fields whose visible text cells should highlight when this scope is active. */
  fields: readonly string[]
}

export const QUOTE_SEARCH_SCOPES: readonly SearchScopeOption[] = [
  {
    value: 'all',
    label: '全部',
    fields: ['sku', 'legacySystemId', 'recordId', 'customer', 'description', 'material', 'style', 'materialStyle', 'salesperson', 'quoter'],
  },
  { value: 'sku', label: 'SKU', fields: ['sku'] },
  { value: 'id', label: '编号/ID', fields: ['legacySystemId', 'recordId'] },
  { value: 'customer', label: '客户', fields: ['customer'] },
  { value: 'description', label: '描述', fields: ['description'] },
  { value: 'materialStyle', label: '材质款式', fields: ['material', 'style', 'materialStyle'] },
  { value: 'person', label: '人员', fields: ['salesperson', 'quoter'] },
] as const

export const PRODUCTION_SEARCH_SCOPES: readonly SearchScopeOption[] = [
  {
    value: 'all',
    label: '全部',
    fields: ['sku', 'businessSku', 'followerSku', 'mabangOrder', 'recordId', 'productionRequirements', 'followerRequirements', 'remark', 'supplier', 'handler', 'salesperson', 'quoter', 'purchaser'],
  },
  { value: 'sku', label: 'SKU', fields: ['sku', 'businessSku', 'followerSku'] },
  { value: 'id', label: '单号/编号', fields: ['mabangOrder', 'recordId'] },
  { value: 'requirements', label: '生产要求', fields: ['productionRequirements', 'followerRequirements', 'remark'] },
  { value: 'supplier', label: '供应商', fields: ['supplier'] },
  { value: 'person', label: '人员', fields: ['handler', 'salesperson', 'quoter', 'purchaser'] },
] as const

export const LABOR_SEARCH_SCOPES: readonly SearchScopeOption[] = [
  {
    value: 'all',
    label: '全部',
    fields: ['sku', 'recordId', 'relatedQuoteId', 'legacyLaborId', 'supplier', 'supplierNotes', 'productionRequirements', 'material', 'style', 'materialStyle', 'orderType', 'salesperson', 'quoter', 'purchaser'],
  },
  { value: 'sku', label: 'SKU', fields: ['sku'] },
  { value: 'id', label: '编号/ID', fields: ['recordId', 'relatedQuoteId', 'legacyLaborId'] },
  { value: 'supplier', label: '供应商', fields: ['supplier', 'supplierNotes'] },
  { value: 'requirements', label: '生产要求', fields: ['productionRequirements'] },
  { value: 'materialStyle', label: '材质款式', fields: ['material', 'style', 'materialStyle'] },
  { value: 'person', label: '人员', fields: ['salesperson', 'quoter', 'purchaser'] },
] as const

export const CONTRACT_SEARCH_SCOPES: readonly SearchScopeOption[] = [
  {
    value: 'all',
    label: '全部',
    fields: ['sku', 'recordId', 'supplier', 'productionRequirements', 'material', 'style', 'materialStyle', 'quoter', 'purchaser'],
  },
  { value: 'sku', label: 'SKU', fields: ['sku'] },
  { value: 'id', label: '编号/ID', fields: ['recordId'] },
  { value: 'supplier', label: '供应商', fields: ['supplier'] },
  { value: 'requirements', label: '生产要求', fields: ['productionRequirements'] },
  { value: 'materialStyle', label: '材质款式', fields: ['material', 'style', 'materialStyle'] },
  { value: 'person', label: '人员', fields: ['quoter', 'purchaser'] },
] as const

export const WORKSPACE_SEARCH_SCOPES: Record<WorkspaceSearchModule, readonly SearchScopeOption[]> = {
  quotation: QUOTE_SEARCH_SCOPES,
  production: PRODUCTION_SEARCH_SCOPES,
  labor: LABOR_SEARCH_SCOPES,
  contract: CONTRACT_SEARCH_SCOPES,
}

export type QuoteSearchScope = (typeof QUOTE_SEARCH_SCOPES)[number]['value']
export type ProductionSearchScope = (typeof PRODUCTION_SEARCH_SCOPES)[number]['value']
export type LaborSearchScope = (typeof LABOR_SEARCH_SCOPES)[number]['value']
export type ContractSearchScope = (typeof CONTRACT_SEARCH_SCOPES)[number]['value']

export function workspaceSearchScopeOptions(
  module: WorkspaceSearchModule,
  options?: { canSeeSupplier?: boolean },
): readonly SearchScopeOption[] {
  const scopes = WORKSPACE_SEARCH_SCOPES[module]
  if (module === 'production' && options?.canSeeSupplier === false) {
    return scopes.filter((item) => item.value !== 'supplier')
  }
  return scopes
}

export function normalizeWorkspaceSearchScope(
  module: WorkspaceSearchModule,
  value: string | null | undefined,
  options?: { canSeeSupplier?: boolean },
): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed || trimmed === 'all') return 'all'
  const allowed = workspaceSearchScopeOptions(module, options)
  return allowed.some((item) => item.value === trimmed) ? trimmed : 'all'
}

export function isValidWorkspaceSearchScope(module: WorkspaceSearchModule, value: string | null | undefined): boolean {
  if (value === undefined || value === null || value === '' || value === 'all') return true
  return WORKSPACE_SEARCH_SCOPES[module].some((item) => item.value === value.trim())
}

export function workspaceSearchScopeLabel(module: WorkspaceSearchModule, scope: string | null | undefined): string {
  const normalized = normalizeWorkspaceSearchScope(module, scope)
  return WORKSPACE_SEARCH_SCOPES[module].find((item) => item.value === normalized)?.label ?? '全部'
}

export function highlightedFieldsForScope(
  module: WorkspaceSearchModule | 'data',
  scope: string | null | undefined,
): ReadonlySet<string> | null {
  const trimmed = typeof scope === 'string' ? scope.trim() : ''
  if (module === 'data') {
    return !trimmed || trimmed === 'all' ? null : new Set([trimmed])
  }
  const normalized = normalizeWorkspaceSearchScope(module, trimmed)
  const option = WORKSPACE_SEARCH_SCOPES[module].find((item) => item.value === normalized)
  return option ? new Set(option.fields) : null
}

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

export function parseWorkspaceSearchTerms(value: string | undefined, maxChars?: number): string[] {
  const normalized = (value ?? '').trim()
  const sliced = maxChars ? normalized.slice(0, maxChars) : normalized
  return sliced.toLocaleLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)
}

/**
 * Only match internal UUID columns when the user explicitly enters a UUID-like string
 * (8 hex digits followed by a hyphen), preventing numeric/short queries like "123"
 * from matching hidden random UUIDs.
 */
export function looksLikeUuidTerm(term: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f-]{1,28}$/i.test(term)
}

/**
 * Only match internal Feishu record IDs (rec...) when the user explicitly searches a rec-prefixed ID.
 */
export function looksLikeFeishuRecordIdTerm(term: string): boolean {
  return /^rec[a-z0-9_-]{4,}$/i.test(term)
}
