import { LoadingStatus } from './LoadingStatus'
import { LayoutGrid } from 'lucide-react'
import { isDataWorkspaceDuplicateColumn, isReferenceImageField, formatReferenceFieldValue } from '../../shared/reference-field-types'
import { dataWorkspaceDisplayRows, dataWorkspaceGroupKey, dataWorkspaceGroupLabel } from './dataWorkspaceGroup'
import type { DataWorkspaceRow } from './dataWorkspaceRecords'
import { referenceColumnDisplayLabel } from '../../shared/reference-config'
import { HighlightedText } from './SearchHighlight'

const CARD_FIELD_LIMIT = 3

export function dataWorkspaceKanbanCardFields(columns: string[], idField: string) {
  return columns.filter((column) => column !== idField && !isReferenceImageField(column) && !isDataWorkspaceDuplicateColumn(column)).slice(0, CARD_FIELD_LIMIT)
}

export function DataWorkspaceKanban({
  category,
  columns,
  idField,
  records,
  groupFields,
  loading,
  loadingMore,
  hasMore,
  total,
  onLoadMore,
}: {
  category: string
  columns: string[]
  idField: string
  records: DataWorkspaceRow[]
  groupFields: readonly string[]
  loading: boolean
  loadingMore: boolean
  hasMore: boolean
  total: number
  onLoadMore: () => void
}) {
  const cardFields = dataWorkspaceKanbanCardFields(columns, idField)
  if (!groupFields.length) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-[#dce5e6] bg-white px-6 py-16 text-center">
        <LayoutGrid size={22} className="text-[#8fbcb0]" />
        <p className="text-sm font-medium text-[#2a3c45]">看板需要先选择分组字段</p>
      </div>
    )
  }

  const groups = dataWorkspaceDisplayRows(records, groupFields).filter((row) => row.kind === 'group')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {loading && !records.length ? (
        <p className="px-4 py-10 text-center text-sm text-[#607078]"><LoadingStatus>正在加载参考记录...</LoadingStatus></p>
      ) : !records.length ? (
        <p className="px-4 py-10 text-center text-sm text-[#607078]">当前没有符合条件的参考记录。</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="flex min-h-full items-start gap-3 p-1">
            {groups.map((group) => {
              const bucket = records.filter((record) => dataWorkspaceGroupKey(record, groupFields) === group.key)
              return (
                <section key={group.key || 'empty'} className="flex w-64 shrink-0 flex-col rounded-lg border border-[#dce5e6] bg-[#f7faf9]">
                  <header className="flex items-center justify-between gap-2 border-b border-[#edf1f2] px-3 py-2">
                    <h3 className="truncate text-sm font-semibold text-[#2a3c45]">{dataWorkspaceGroupLabel(group.key)}</h3>
                    <span className="text-xs tabular-nums text-[#607078]">{group.count}</span>
                  </header>
                  <div className="flex flex-col gap-2 p-2">
                    {bucket.map((record) => {
                      const title = formatReferenceFieldValue(idField, record.values[idField] || record.businessId) || record.businessId || '未命名记录'
                      return (
                        <article key={record.id} className="rounded-md border border-[#dce5e6] bg-white px-3 py-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                          <p className="truncate text-sm font-medium text-[#2a3c45]"><HighlightedText text={title} field={idField} /></p>
                          {cardFields.map((field) => {
                            const value = formatReferenceFieldValue(field, record.values[field])
                            return (
                              <p key={field} className="mt-1 truncate text-xs text-[#607078]">
                                <span className="text-[#607078]">{referenceColumnDisplayLabel(category, field)}</span>
                                {value ? <> <HighlightedText text={value} field={field} /></> : ' 空'}
                              </p>
                            )
                          })}
                        </article>
                      )
                    })}
                  </div>
                </section>
              )
            })}
          </div>
        </div>
      )}
      <div className="mt-2 flex shrink-0 items-center justify-between gap-3 text-sm text-[#607078]">
        <span>已加载 {records.length} / {total} 条</span>
        {hasMore && (
          <button type="button" disabled={loadingMore} onClick={onLoadMore} className="font-medium text-[#087f68] hover:text-[#056a57] disabled:opacity-50">
            {loadingMore ? <LoadingStatus>正在加载...</LoadingStatus> : '加载更多'}
          </button>
        )}
      </div>
    </div>
  )
}
