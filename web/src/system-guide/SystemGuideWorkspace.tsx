import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { BookOpen, ChevronRight, FileSpreadsheet, Search, Users } from 'lucide-react'
import { exportGuideCategories, exportGuides, filterExportGuides } from './exportGuides'
import { ExportGuideDetail } from './ExportGuideDetail'
import { ExportRouteOverview } from './ExportRouteOverview'

export function SystemGuideWorkspace() {
  const [params, setParams] = useSearchParams()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('全部')
  const matches = filterExportGuides(query, category)
  const guide = matches.find((item) => item.id === params.get('export')) ?? matches[0]
  const select = (id: string) => {
    setParams({ export: id }, { replace: true })
  }
  const selectFromOverview = (id: string) => {
    setQuery('')
    setCategory('全部')
    select(id)
  }
  return <main className="mx-auto w-full min-w-0 max-w-[1480px] space-y-5 py-3 sm:py-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div><p className="mb-2 text-xs font-semibold tracking-widest text-brand-ink">AIBJ · 使用指南</p><h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><BookOpen size={25} className="text-brand-ink" aria-hidden="true" />系统说明</h1><p className="mt-2 text-sm leading-6 text-muted">先找到导出场景，再核对匹配条件、图片来源与每一列的取值。</p></div>
      <div className="flex flex-wrap gap-2 text-xs"><span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-2 text-muted"><Users size={14} aria-hidden="true" />所有登录用户可读</span><span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-2 text-muted"><FileSpreadsheet size={14} aria-hidden="true" />{exportGuides.length} 个导出与下载场景</span></div>
    </div>
    <ExportRouteOverview onSelect={selectFromOverview} />
    <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)]">
      <aside aria-label="导出说明目录" className="min-w-0 rounded-card border border-border bg-surface p-4 shadow-sm lg:sticky lg:top-[84px]">
        <label htmlFor="export-guide-search" className="mb-2 block text-sm font-semibold">查找导出说明</label>
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 text-muted" size={16} aria-hidden="true" /><input id="export-guide-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索字段、图片、条件…" className="h-10 w-full rounded-control border border-border-strong bg-surface pl-9 pr-3 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-focus" /></div>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="按业务分类筛选">{['全部', ...exportGuideCategories].map((name) => <button key={name} type="button" onClick={() => setCategory(name)} aria-pressed={category === name} className={'rounded-full border px-2.5 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ' + (category === name ? 'border-brand bg-brand-surface text-brand-ink' : 'border-border bg-surface text-muted hover:border-brand')}>{name}</button>)}</div>
        <p role="status" className="my-3 text-xs text-muted">找到 {matches.length} 个场景</p>
        <nav aria-label="导出场景" className="grid gap-2 sm:grid-cols-2 lg:max-h-[calc(100vh-340px)] lg:grid-cols-1 lg:overflow-y-auto">{matches.map((item) => <button key={item.id} type="button" aria-current={guide?.id === item.id ? 'true' : undefined} onClick={() => select(item.id)} className={'flex items-center gap-2 rounded-control border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ' + (guide?.id === item.id ? 'border-brand bg-brand-surface text-brand-ink' : 'border-border bg-surface text-text hover:bg-canvas')}><span className="min-w-0 flex-1"><span className="block text-xs text-muted">{item.category}</span><span className="mt-1 block text-sm font-semibold leading-6">{item.title}</span><span className="mt-1 block text-[11px] text-muted">{item.fields.length ? item.fields.length + ' 列 · ' : ''}{item.limit}</span></span><ChevronRight size={15} className="shrink-0" aria-hidden="true" /></button>)}</nav>
        {matches.length === 0 && <p className="rounded-control bg-canvas p-3 text-sm leading-6 text-muted">没有匹配结果。可换一个关键词，或切换到“全部”分类。</p>}
      </aside>
      {guide ? <ExportGuideDetail key={guide.id} guide={guide} /> : <section className="rounded-card border border-border bg-surface p-8 text-center"><Search className="mx-auto text-muted" aria-hidden="true" /><h2 className="mt-3 font-semibold">没有找到相关导出说明</h2><p className="mt-2 text-sm text-muted">试试“SKU”“版费”“CAD”或“空值”。</p><button className="mt-4 rounded-control bg-brand px-4 py-2 text-sm font-semibold text-white" onClick={() => { setQuery(''); setCategory('全部') }}>重置筛选</button></section>}
    </div>
    <footer className="border-t border-border pt-4 text-xs leading-6 text-muted">规则核对：2026-10-29 · 依据本仓库当前导出代码与内置 Excel 模板整理。说明不读取真实业务数据；业务规则与模板调整时须同步维护本页。</footer>
  </main>
}
