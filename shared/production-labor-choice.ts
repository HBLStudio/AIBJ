export function productionNeedsLaborConfirmation(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return true
  const values = payload as Record<string, unknown>
  if (values.skipLaborConfirmation === true || values.skipLaborConfirmation === 'true') return false
  if (values.skipLaborConfirmation === false || values.skipLaborConfirmation === 'false') return true
  if (values.laborFlow === '直接合同下单' || values.laborFlow === '否') return false
  return true
}
