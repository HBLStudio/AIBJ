import { useState } from 'react'
import { Link } from 'react-router'
import { Search } from 'lucide-react'
import { formatDateTime } from './OperationsFormat'
import { UiButton } from './UiButton'

export type LookupJob = {
  id: string
  jobTypeLabel: string
  statusLabel: string
  errorLabel: string | null
  createdAt: string
}

export type LookupRecord = {
  id: string
  kind: 'quote' | 'labor'
  kindLabel: string
  recordId: string | null
  status: string
  customer: string | null
  updatedAt: string
  href: string | null
  jobs: LookupJob[]
}

export function OperationsLookupTab({
  query,
  records,
  loading,
  onSearch,
}: {
  query: string
  records: LookupRecord[] | null
  loading: boolean
  onSearch: (value: string) => void
}) {
  const [draft, setDraft] = useState(query)
  return <section className="space-y-4">
    <form className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); onSearch(draft.trim()) }}>
      <label className="sr-only" htmlFor="operations-record-lookup">飞书记录 ID 或本地编号</label>
      <input id="operations-record-lookup" value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="输入飞书记录 ID，至少 4 个字符" className="h-10 min-w-[240px] flex-1 rounded-md border border-[#dce5e6] bg-white px-3 text-sm text-[#1f3038] outline-none focus:border-[#8fbcb0]" />
      <UiButton type="submit" disabled={loading || draft.trim().length < 4} variant="primary" size="lg"><Search size={15} />查找</UiButton>
    </form>
    {loading && <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-10 text-center text-sm text-[#607078]">正在查找…</div>}
    {!loading && records && records.length === 0 && <div className="rounded-lg border border-[#dce5e6] bg-white px-4 py-10 text-center text-sm text-[#607078]">没有找到匹配记录</div>}
    {!loading && records && records.length > 0 && <div className="space-y-3">{records.map((record) => <article key={`${record.kind}:${record.id}`} className="rounded-lg border border-[#dce5e6] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs text-[#607078]">{record.kindLabel}</p>
          <h3 className="mt-1 text-sm font-semibold text-[#1f3038]">{record.recordId ?? '尚未同步飞书记录 ID'}</h3>
          <p className="mt-1 text-xs text-[#607078]">{record.status}{record.customer ? ` · ${record.customer}` : ''} · 更新于 {formatDateTime(record.updatedAt)}</p>
        </div>
        {record.href ? <Link to={record.href} className="text-sm font-semibold text-[#087f68] hover:underline">打开详情</Link> : <span className="text-xs text-[#607078]">无法打开详情</span>}
      </div>
      {record.jobs.length > 0 && <ul className="mt-3 space-y-1 border-t border-[#edf1f2] pt-3 text-xs text-[#607078]">{record.jobs.map((job) => <li key={job.id}>{job.jobTypeLabel} · {job.statusLabel}{job.errorLabel ? ` · ${job.errorLabel}` : ''} · {formatDateTime(job.createdAt)}</li>)}</ul>}
    </article>)}</div>}
  </section>
}
