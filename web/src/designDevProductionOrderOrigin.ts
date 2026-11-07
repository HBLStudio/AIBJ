import type { ExcelProductionOrderOrigin } from '../../shared/labor-actions'

export function designDevProductionOrderOrigin(roleCodes: string[], allowedOrigins: ExcelProductionOrderOrigin[]): ExcelProductionOrderOrigin {
  if (roleCodes.includes('design_dev') && allowedOrigins.includes('design_dev')) return 'design_dev'
  if (roleCodes.includes('quoter') && allowedOrigins.includes('quoter')) return 'quoter'
  return allowedOrigins.includes('design_dev') ? 'design_dev' : 'quoter'
}
