import { LoadingStatus } from './LoadingStatus'
import { useState } from 'react'
import { Link } from 'react-router'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { formatDateTime } from './OperationsFormat'
import { UiButton } from './UiButton'

export type OperationsLogCategoryOption = { id: string; name: string }
export type OperationsLogTypeOption = { id: string; label: string }

export type OperationsLogItem = {
  id: string
  category: string
  categoryLabel: string
  type: string
  typeLabel: string
  title: string
  detail: string | null
  actorName: string | null
  recordId: string | null
  href: string | null
  status: string | null
  statusLabel: string | null
  createdAt: string
}

export function OperationsLogsTab({
  category,
  categories,
  type,
  types,
  query,
  items,
  total,
  page,
  pageCount,
  loading,
  onCategoryChange,
  onTypeChange,
  onSearch,
  onPreviousPage,
  onNextPage,
}: {
  category: string
  categories: OperationsLogCategoryOption[]
  type: string
  types: OperationsLogTypeOption[]
  query: string
  items: OperationsLogItem[]
  total: number
  page: number
  pageCount: number
  loading: boolean
  onCategoryChange: (value: string) => void
  onTypeChange: (value: string) => void
  onSearch: (query: string) => void
  onPreviousPage: () => void
  onNextPage: () => void
}) {
  const [draft, setDraft] = useState(query)
  return <section className="space-y-4">
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="日志类别">
      {categories.map((item) => <button key={item.id} type="button" role="tab" aria-selected={category === item.id} onClick={() => onCategoryChange(item.id)} className={`h-9 rounded-md px-3 text-sm font-semibold ${category === item.id ? 'bg-[#087f68] text-white' : 'border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68]'}`}>{item.name}</button>)}
    </div>
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); onSearch(draft.trim()) }}>
      <label className="sr-only" htmlFor="operations-log-type">类型</label>
      <select id="operations-log-type" value={type} onChange={(event) => onTypeChange(event.target.value)} className="h-10 rounded-md border border-[#dce5e6] bg-white px-3 text-sm text-[#1f3038]">
        <option value="">全部类型</option>
        {types.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
      <label className="sr-only" htmlFor="operations-log-query">关键词</label>
      <input id="operations-log-query" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="记录 ID、人员或正文" className="h-10 min-w-[200px] flex-1 rounded-md border border-[#dce5e6] bg-white px-3 text-sm outline-none focus:border-[#8fbcb0]" />
      <UiButton type="submit" disabled={loading} variant="primary" size="lg">查询</UiButton>
    </form>
    {loading && items.length === 0 ? <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-10 text-center text-sm text-[#607078]"><LoadingStatus>正在加载日志...</LoadingStatus></div> : <section className="rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
      {items.length === 0 ? <div className="px-4 py-10 text-center text-sm text-[#607078]">暂无日志</div> : <div className="overflow-x-auto"><table className="w-full min-w-[880px] text-left text-sm"><thead className="bg-[#f8fafb] text-xs text-[#607078]"><tr>
        <th className="px-4 py-3 font-medium">时间</th><th className="px-4 py-3 font-medium">类型</th><th className="px-4 py-3 font-medium">内容</th><th className="px-4 py-3 font-medium">人员</th><th className="px-4 py-3 font-medium">记录</th>
      </tr></thead><tbody>{items.map((item) => <tr key={item.id} className="border-t border-[#edf1f2]">
        <td className="whitespace-nowrap px-4 py-3 text-xs text-[#607078]">{formatDateTime(item.createdAt)}</td>
        <td className="px-4 py-3 text-[#40525b]">{item.typeLabel}{item.statusLabel ? <span className="mt-0.5 block text-[11px] text-[#607078]">{item.statusLabel}</span> : null}</td>
        <td className="max-w-[360px] px-4 py-3 text-[#607078]"><span className="block truncate" title={item.title}>{item.title}</span>{item.detail && <span className="mt-0.5 block truncate text-xs text-[#607078]" title={item.detail}>{item.detail}</span>}</td>
        <td className="px-4 py-3 text-xs text-[#607078]">{item.actorName ?? '—'}</td>
        <td className="px-4 py-3 text-xs">{item.href && item.recordId ? <Link to={item.href} className="font-medium text-[#087f68] hover:underline">{item.recordId}</Link> : (item.recordId ?? '—')}</td>
      </tr>)}</tbody></table></div>}
      {total > 0 && <footer className="flex items-center justify-between border-t border-[#edf1f2] px-4 py-2.5"><span className="text-xs text-[#607078]">共 {total} 条 · 第 {page} / {pageCount} 页</span><div className="flex items-center gap-1"><button type="button" aria-label="上一页日志" disabled={page <= 1 || loading} onClick={onPreviousPage} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronLeft size={15} /></button><button type="button" aria-label="下一页日志" disabled={page >= pageCount || loading} onClick={onNextPage} className="grid size-8 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><ChevronRight size={15} /></button></div></footer>}
    </section>}
  </section>
}
