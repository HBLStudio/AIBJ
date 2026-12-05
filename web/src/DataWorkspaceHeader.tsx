import { Download, LockKeyhole, Plus } from 'lucide-react'
import { referenceTableDisplayName, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config'
import { SupplierRosterImport } from './SupplierRosterImport'
import { UiButton } from './UiButton'

export function DataWorkspaceHeader({ category, loading, canEdit, onCreate, onImported }: {
  category: string | null
  loading: boolean
  canEdit: boolean
  onCreate: () => void
  onImported: () => void
}) {
  return <section aria-label="当前数据表" className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
    <div className="flex min-w-0 items-center gap-3">
      <h1 className="min-w-0 break-words text-xl font-semibold text-ink-strong">{category ? referenceTableDisplayName(category) : (loading ? '正在加载基础数据…' : '基础数据')}</h1>
      {category && !canEdit && <span className="inline-flex shrink-0 items-center gap-1 rounded-control bg-surface px-2 py-1 text-xs text-muted"><LockKeyhole size={12} aria-hidden="true" />只读</span>}
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {category === SUPPLIER_ROSTER_TABLE && <a href="/api/data/suppliers/export.xlsx" download className="inline-flex items-center gap-2 rounded-control border border-[#dce5e6] bg-white px-3 py-2 text-sm font-medium text-ink-strong hover:bg-surface focus-visible:outline-2 focus-visible:outline-[#087f68]">
        <Download size={15} aria-hidden="true" />导出编号清单
      </a>}
      {category === SUPPLIER_ROSTER_TABLE && <SupplierRosterImport disabled={!canEdit} onImported={onImported} />}
      <UiButton onClick={onCreate} disabled={!category || !canEdit} variant="primary" title={category && !canEdit ? '当前数据表为只读，无法新增记录' : undefined}>
        <Plus size={15} aria-hidden="true" />新增
      </UiButton>
    </div>
  </section>
}
