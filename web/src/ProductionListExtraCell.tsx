import { productionListAttachmentFields } from '../../shared/production-list-fields'
import { ProductionListAttachments } from './ProductionListAttachments'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { productionFieldValue, type ProductionListRecord } from './productionWorkspaceTypes'
import { workspaceListTextClampStyle } from './workspaceListDensity'

export function ProductionListExtraCell({ field, record }: { field: string; record: ProductionListRecord }) {
  if (productionListAttachmentFields.some((id) => id === field)) return <ProductionListAttachments files={record[field as (typeof productionListAttachmentFields)[number]] ?? []} download={field === 'dxfFiles'} />
  const value = productionFieldValue(field, record)
  if (!value) return <>—</>
  if (['urgency', 'style', 'material', 'needsCadConfirmation', 'needsMold'].includes(field)) return <DataWorkspaceSelectTag value={value} />
  return <p className="line-clamp-3 whitespace-pre-wrap leading-5" style={workspaceListTextClampStyle} title={value}>{value}</p>
}
