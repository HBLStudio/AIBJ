import { LoadingStatus } from './LoadingStatus'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { formatReferenceFieldValue } from '../../shared/reference-field-types'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { ReferenceTableColumnSettings, type ReferenceTableView } from './ReferenceTableColumnSettings'
import { ReferenceTableFilters, type ReferenceTableFilter, type ReferenceTableFilterField } from './ReferenceTableFilters'

export type ReferenceTableRecord = {
  businessId: string
  fields: Array<{ label: string; value: string }>
  images: Array<{ label: string; url: string; name: string }>
  columnOrder?: readonly string[]
}

type ReferenceTableModalProps = {
  label: string
  category: string
  records: ReferenceTableRecord[]
  missingIds: string[]
  page: number
  pageSize: number
  total: number
  columns: string[]
  availableColumns: string[]
  filterFields: ReferenceTableFilterField[]
  hiddenColumns: string[]
  canConfigure: boolean
  filter: ReferenceTableFilter
  loading: boolean
  error: string | null
  onPageChange: (page: number) => void
  onViewSaved: (view: ReferenceTableView) => void
  onFilterApply: (filter: ReferenceTableFilter) => void
  onClose: () => void
}

function displayReferenceCell(label: string, value: string | undefined) {
  return formatReferenceFieldValue(label, value) || '—'
}

export function ReferenceTableModal({ label, category, records, missingIds, page, pageSize, total, columns, availableColumns, filterFields, hiddenColumns, canConfigure, filter, loading, error, onPageChange, onViewSaved, onFilterApply, onClose }: ReferenceTableModalProps) {
  const preview = useImagePreview()
  const valuesByRecord = records.map((record) => new Map(record.fields.map((field) => [field.label, field.value])))
  const tableColumns = columns
  const totalPages = Math.max(1, Math.ceil(total / pageSize))

  return (
    <div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-labelledby="reference-table-title" className="ui-dialog flex max-h-[min(760px,calc(100vh-32px))] w-full max-w-[1180px] flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#e5ebec] px-5 py-4">
          <div>
            <h2 id="reference-table-title" className="text-base font-semibold text-[#1f3038]">{label}参考表</h2>
            <p className="mt-1 text-xs text-[#607078]">{category}</p>
          </div>
          <div className="flex items-center gap-2">{canConfigure && <ReferenceTableColumnSettings category={category} columns={availableColumns} hiddenColumns={hiddenColumns} onSaved={onViewSaved} />}<button type="button" aria-label="关闭参考表" title="关闭" onClick={onClose} className="grid size-9 place-items-center rounded-md border border-[#dce5e6] text-[#607078] hover:bg-[#f4f7f6]"><X size={17} /></button></div>
        </header>
        <div className="border-b border-[#edf1f2] px-5 py-3"><ReferenceTableFilters fields={filterFields} appliedFilter={filter} onApply={onFilterApply} /></div>
        <div className="min-h-0 flex-1 overflow-auto p-5">
          {loading && <div className="py-12 text-center text-sm text-[#607078]"><LoadingStatus>正在加载参考表...</LoadingStatus></div>}
          {!loading && error && <div className="rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-3 text-sm text-[#a94a36]">{error}</div>}
          {!loading && !error && records.length === 0 && <div className="rounded-md border border-dashed border-[#dce5e6] px-4 py-12 text-center text-sm text-[#607078]">暂无已同步的参考记录</div>}
          {!loading && !error && records.length > 0 && (
            <table className="min-w-full text-left text-[13px] text-[#40525b]">
              <thead className="bg-[#f8fafb] text-xs font-semibold text-[#607078]">
                <tr>
                  <th className="sticky left-0 z-[1] min-w-[64px] border-b border-[#e5ebec] px-3 py-3">序号</th>
                  {tableColumns.map((column) => <th key={column} className="min-w-[150px] border-b border-[#e5ebec] px-3 py-3">{column}</th>)}
                </tr>
              </thead>
              <tbody>
                {valuesByRecord.map((values, index) => (
                  <tr key={records[index]!.businessId} className="border-b border-[#edf1f2] last:border-b-0">
                    <td className="sticky left-0 bg-white px-3 py-3 align-top text-[#607078]">{index + 1}</td>
                    {tableColumns.map((column) => {
                      const images = records[index]!.images.filter((image) => image.label === column)
                      const image = images[0]
                      return <td key={column} className="whitespace-pre-line px-3 py-3 align-top">
                        {image ? (
                          <button type="button" aria-label={`查看${image.name}`} onClick={() => preview.open(images, 0)} {...bindImageHover(preview, image)} className="group grid size-12 cursor-zoom-in place-items-center overflow-hidden rounded-md border border-[#dce5e6] bg-[#f8fafb]">
                            <img src={image.url} alt={image.name} width={48} height={48} loading="lazy" decoding="async" className="size-full object-cover transition group-hover:scale-105" />
                          </button>
                        ) : displayReferenceCell(column, values.get(column))}
                      </td>
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!loading && !error && missingIds.length > 0 && <p className="mt-3 text-xs text-[#9a722d]">有 {missingIds.length} 条识别参考记录尚未同步到本地。</p>}
          {!loading && !error && total > 0 && (
            <div className="mt-4 flex items-center justify-between border-t border-[#edf1f2] pt-3 text-xs text-[#607078]">
              <span>共 {total} 条 · 第 {page} / {totalPages} 页</span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={page <= 1} onClick={() => onPageChange(page - 1)} className="inline-flex h-8 items-center gap-1 rounded-md border border-[#dce5e6] bg-white px-2.5 hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={14} />上一页</button>
                <button type="button" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} className="inline-flex h-8 items-center gap-1 rounded-md border border-[#dce5e6] bg-white px-2.5 hover:bg-[#f4f7f6] disabled:cursor-not-allowed disabled:opacity-50">下一页<ChevronRight size={14} /></button>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
