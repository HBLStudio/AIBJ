import { ArrowRight, Check, Columns3, FileSpreadsheet, Info, ShieldCheck } from 'lucide-react'
import type { ExportGuide } from './types'

export function ExportGuideDetail({ guide }: { guide: ExportGuide }) {
  return <article aria-labelledby="export-guide-title" className="min-w-0 rounded-card border border-border bg-surface shadow-sm">
    <div className="border-b border-border p-5 sm:p-6">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-semibold">
        <span className="rounded-full bg-brand-surface px-2.5 py-1 text-brand-ink">{guide.category}</span>
        <span className="rounded-full bg-surface-muted px-2.5 py-1 text-muted">{guide.limit}</span>
        {guide.fields.length > 0 && <span className="rounded-full bg-surface-muted px-2.5 py-1 text-muted">{guide.fields.length} 列</span>}
      </div>
      <h2 id="export-guide-title" className="text-xl font-semibold tracking-tight text-text">{guide.title}</h2>
      <p className="mt-2 text-sm leading-7 text-muted">{guide.summary}</p>
      <dl className="mt-4 grid gap-3 rounded-control bg-surface-muted p-4 text-sm leading-6">
        <div className="grid gap-1 sm:grid-cols-[76px_1fr]"><dt className="font-semibold text-text">操作入口</dt><dd>{guide.entry}</dd></div>
        <div className="grid gap-1 sm:grid-cols-[76px_1fr]"><dt className="flex items-center gap-1 font-semibold text-text"><ShieldCheck size={14} aria-hidden="true" />谁能导出</dt><dd>{guide.permission}</dd></div>
        <div className="grid gap-1 sm:grid-cols-[76px_1fr]"><dt className="flex items-center gap-1 font-semibold text-text"><FileSpreadsheet size={14} aria-hidden="true" />文件格式</dt><dd>{guide.output}</dd></div>
      </dl>
    </div>
    <div className="space-y-6 p-5 sm:p-6">
      <section aria-labelledby="export-match-title">
        <h3 id="export-match-title" className="mb-3 text-base font-semibold">匹配条件与导出门槛</h3>
        <ul className="space-y-2.5 text-sm leading-7 text-text">{guide.match.map((rule) => <li key={rule} className="flex gap-2.5"><Check className="mt-1.5 shrink-0 text-brand-ink" size={15} aria-hidden="true" /><span>{rule}</span></li>)}</ul>
      </section>
      <section aria-label="本场景导出流程" className="rounded-control border border-border bg-canvas p-3">
        <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{guide.flow.map((step, index) => <li key={step} className="flex min-w-0 items-center gap-2 rounded-control border border-border bg-surface p-3 text-xs leading-5"><span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-surface font-semibold text-brand-ink">{index + 1}</span><span className="flex-1">{step}</span>{index < guide.flow.length - 1 && <ArrowRight className="shrink-0 text-muted" size={13} aria-hidden="true" />}</li>)}</ol>
      </section>
      {guide.fields.length > 0 && <section aria-labelledby="export-fields-title">
        <div className="mb-3 flex items-center gap-2"><Columns3 className="text-brand-ink" size={18} aria-hidden="true" /><h3 id="export-fields-title" className="text-base font-semibold">字段顺序与取值</h3><span className="text-xs text-muted">从左至右 · {guide.fields.length} 列</span></div>
        <p className="mb-3 text-xs leading-6 text-muted">列位对应实际 Excel 列字母；保留空列、重复列名和模板原有命名。长表可在表内滚动查看全部字段。</p>
        <div className="max-h-[560px] overflow-auto rounded-control border border-border" tabIndex={0} role="region" aria-label="导出字段明细">
          <table className="w-full min-w-[540px] border-collapse text-left text-sm">
            <caption className="sr-only">{guide.title}的全部字段，按 Excel 列顺序排列</caption>
            <thead className="sticky top-0 z-10 bg-surface-muted text-xs text-muted"><tr><th scope="col" className="w-16 border-b border-border p-3">列位</th><th scope="col" className="w-[30%] border-b border-border p-3">导出字段</th><th scope="col" className="border-b border-border p-3">取值与规则</th></tr></thead>
            <tbody>{guide.fields.map((field) => <tr key={field.column} className="border-b border-border last:border-b-0 even:bg-canvas"><th scope="row" className="p-3 align-top font-mono text-xs font-semibold text-brand-ink">{field.column}</th><td className="whitespace-pre-line break-words p-3 align-top font-medium leading-6">{field.name}</td><td className="p-3 align-top leading-6 text-muted">{field.description}</td></tr>)}</tbody>
          </table>
        </div>
      </section>}
      <div className="grid gap-4">{guide.sections.map((section) => <section key={section.title} className="rounded-control border border-border p-4 sm:p-5"><h3 className="mb-3 text-sm font-semibold text-text">{section.title}</h3><ul className="space-y-2.5 text-sm leading-7 text-muted">{section.items.map((item) => <li key={item} className="flex gap-2"><span className="mt-3 size-1 shrink-0 rounded-full bg-border-strong" aria-hidden="true" /><span>{item}</span></li>)}</ul></section>)}</div>
      <p className="flex items-start gap-2 rounded-control bg-brand-surface p-3 text-xs leading-6 text-brand-ink"><Info className="mt-1 shrink-0" size={14} aria-hidden="true" />说明权限对所有登录用户开放；能阅读本页不代表能查看、导出他人的业务记录。实际操作仍执行原有权限、状态和条数校验。</p>
    </div>
  </article>
}
