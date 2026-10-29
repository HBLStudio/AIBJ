import { ArrowDown, ArrowRight, GitBranch } from 'lucide-react'

export function ExportRouteOverview({ onSelect }: { onSelect: (id: string) => void }) {
  const button = 'rounded-control border border-border bg-surface px-3 py-2 text-left text-xs font-semibold leading-5 transition hover:border-brand hover:bg-brand-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'
  return <details className="group rounded-card border border-border bg-surface shadow-sm" open>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4 text-sm font-semibold"><span className="flex items-center gap-2"><GitBranch size={17} className="text-brand-ink" aria-hidden="true" />导出怎么选？先看这张图</span><span className="text-xs font-normal text-muted">可收起</span></summary>
    <div className="grid gap-4 border-t border-border p-4 lg:grid-cols-[1fr_1.6fr]">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        {[['珠宝报价', 'quote-excel', '导出Excel · 100 条'], ['生产数据', 'production-inventory', '库存 SKU · 5000 条'], ['工费只读', 'labor-confirmed', '确认工费 · 无图片 · 5000 条'], ['报价员', 'labor-detail', '工费明细 · 含图片 · 100 条']].map(([label, id, description]) => <button key={id} className={button + ' flex items-center gap-2'} onClick={() => onSelect(id)} aria-label={'查看' + description + '说明'}><span className="min-w-[66px] text-muted">{label}</span><ArrowRight size={13} className="shrink-0 text-muted" aria-hidden="true" /><span>{description}</span></button>)}
      </div>
      <div className="rounded-control border border-border bg-canvas p-3">
        <p className="text-xs font-semibold text-brand-ink">合同下单 → 导出合同（整批最多 100 条）</p>
        <p className="mt-1 text-xs leading-6 text-muted">先按已保存的工费路径分流，两条路径不能混选</p>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div><p className="flex items-center gap-1 text-xs font-semibold"><ArrowDown size={13} aria-hidden="true" />正常工费确认</p><div className="mt-2 grid gap-2"><button className={button} onClick={() => onSelect('contract-silver')}>材质含“银” / S925 → 银货合同</button><button className={button} onClick={() => onSelect('contract-other')}>其他材质 → 非银货合同</button></div></div>
          <div><p className="flex items-center gap-1 text-xs font-semibold"><ArrowDown size={13} aria-hidden="true" />跳过工费确认</p><div className="mt-2 grid gap-2"><button className={button} onClick={() => onSelect('purchase-accessories')}>① 供应商含“易发配件”优先<br />③ 其他非金 → 易发配件表</button><button className={button} onClick={() => onSelect('purchase-gold')}>② 其他供应商 + 金材质 → 金货表</button></div></div>
        </div>
      </div>
    </div>
  </details>
}
