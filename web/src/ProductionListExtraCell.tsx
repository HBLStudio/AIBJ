import { productionListAttachmentFields } from '../../shared/production-list-fields'
import { ProductionListAttachments, type ProductionAttachmentCellEdit } from './ProductionListAttachments'
import { ProductionWorkflowMediaCell } from './ProductionWorkflowMediaCell'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { ProductionBooleanCell } from './ProductionBooleanCell'
import { productionFieldValue, type ProductionListRecord } from './productionWorkspaceTypes'
import { workspaceListTextClampStyle } from './workspaceListDensity'
import { HighlightedText } from './SearchHighlight'

export function ProductionListExtraCell({ field, record, edit }: { field: string; record: ProductionListRecord; edit?: ProductionAttachmentCellEdit }) {
  if (field === 'sampleImages' || field === 'moldImages') return <ProductionWorkflowMediaCell files={record[field] ?? []} label={field === 'sampleImages' ? '产品影像' : '版种影像'} />
  if (productionListAttachmentFields.some((id) => id === field)) return <ProductionListAttachments files={record[field as (typeof productionListAttachmentFields)[number]] ?? []} download={field === 'dxfFiles'} edit={edit} />
  const value = productionFieldValue(field, record)
  if (!value) return <>—</>
  if (['needsCadConfirmation', 'needsProductImages', 'needsMold', 'laborFlow'].includes(field)) return <ProductionBooleanCell name={(record.businessId || record.sku || record.id) + ' ' + (field === 'needsMold' ? '需要确认版种' : field === 'needsProductImages' ? '是否需要提供产品影像' : field === 'laborFlow' ? '需要工费审核' : '需要确认CAD图')} value={value} />
  if (['urgency', 'style', 'material'].includes(field)) return <DataWorkspaceSelectTag value={value} />
  return <p className="line-clamp-3 whitespace-pre-wrap leading-5" style={workspaceListTextClampStyle} title={value}>{field === 'remark' ? <HighlightedText text={value} field="remark" snippet /> : value}</p>
}
