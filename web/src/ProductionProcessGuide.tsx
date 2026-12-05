import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowRight, BookOpen, Camera, CheckCheck, ClipboardList, FileCheck2, FilePlus2, Gem, PackageCheck, Users, X } from 'lucide-react'
import { UiButton } from './UiButton'
import { WorkspaceActionButton } from './WorkspaceActionButton'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'
import { productionGuidePath, productionGuideRoles, type ProductionGuideRole, type ProductionGuideStep } from './productionProcessGuideModel'

const icons = { create: FilePlus2, people: Users, cad: Gem, check: CheckCheck, supplier: Users, price: ClipboardList, contract: FileCheck2, camera: Camera, package: PackageCheck }
const roleLabel = (role: ProductionGuideRole) => productionGuideRoles.find((item) => item.id === role)?.label
const tone = (role: ProductionGuideRole) => role === 'sales' ? 'border-[#b9d5f5] bg-[#e2efff] text-[#214f83]' : role === 'follower' ? 'border-[#acd9c9] bg-[#ddf3eb] text-[#1c6552]' : 'border-border bg-surface-muted text-text'

function StepCard({ step, next }: { step: ProductionGuideStep & { number: number }; next?: string }) {
  const Icon = icons[step.icon]
  return <li className="relative pb-5 pl-12 last:pb-0" data-guide-step={step.id}>
    <span aria-hidden="true" className={`absolute left-0 top-0 grid size-9 place-items-center rounded-full border text-sm font-semibold ${tone(step.role)}`}>{String(step.number).padStart(2, '0')}</span>
    {next && <div aria-hidden="true" className="absolute bottom-1 left-[17px] top-10 w-px bg-border"><ArrowDown size={14} className="absolute bottom-0 -left-[6px] bg-surface-muted text-muted" /></div>}
    <article className="min-w-0 overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-muted/60 px-4 py-3">
        <Icon size={18} aria-hidden="true" className="shrink-0 text-muted" />
        <h3 className="text-base font-semibold text-ink">{step.title}</h3>
        <span className={`rounded-md border px-2 py-0.5 text-sm ${tone(step.role)}`}>{roleLabel(step.role)}</span>
        {step.condition && <span className="text-sm text-muted">{step.condition}</span>}
      </div>
      <div className="space-y-3 p-4 text-sm leading-6">
        <p className="text-text">{step.action}</p>
        {step.fields.length > 0 && <div><p className="mb-2 font-medium text-ink">填写 / 选择 / 上传</p><ul aria-label="办理字段" className="flex flex-wrap gap-2">{step.fields.map((field) => <li key={field.label} data-guide-required={field.required || undefined} className="rounded-lg border border-border bg-surface px-2.5 py-1 text-text">
          {field.label}{field.required && <span aria-label="必填" className="ml-1 font-bold text-danger">*</span>}{field.when && <span className="ml-1 text-muted">（{field.when}时）</span>}
        </li>)}</ul></div>}
        {step.check && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface-muted px-3 py-2"><span className="font-medium text-ink">只需核对</span>{step.check.map((field) => <span key={field} className="text-muted">{field}</span>)}</div>}
        <p className="break-words text-muted">{step.tip}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-muted"><BookOpen size={14} aria-hidden="true" className="shrink-0" /><span>{step.where}</span></p>
      </div>
    </article>
    {next && <p className="mt-2 flex items-center gap-1 text-sm text-muted"><ArrowRight size={14} aria-hidden="true" />下一步：{next}</p>}
  </li>
}

function ProcessGuideDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [role, setRole] = useState<ProductionGuideRole>('all')
  const [orderType, setOrderType] = useState<'样品' | '大货'>('样品')
  const path = productionGuidePath(orderType)
  const steps = path.filter((step) => role === 'all' || step.role === role)
  useNewQuoteDialogFocus(dialogRef, false, onClose)
  const resetScroll = () => contentRef.current?.scrollTo({ top: 0 })
  return createPortal(<div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-3 sm:p-5" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="production-process-guide-title" className="flex max-h-[calc(100dvh-24px)] w-full max-w-4xl flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-panel sm:max-h-[calc(100dvh-40px)]">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-4 sm:px-6">
        <div><h2 id="production-process-guide-title" className="flex items-center gap-2 text-lg font-semibold text-ink"><BookOpen size={20} aria-hidden="true" />生产流程说明</h2><p className="mt-1 text-sm leading-6 text-muted">按顺序办理，按角色查看。<span className="font-bold text-danger">*</span> 为该步骤必填；带条件的项目仅在条件成立时必填。</p></div>
        <button type="button" aria-label="关闭流程说明" data-dialog-initial-focus onClick={onClose} className="grid size-9 shrink-0 place-items-center rounded-control text-muted hover:bg-surface-muted"><X size={20} aria-hidden="true" /></button>
      </header>
      <div className="shrink-0 space-y-3 border-b border-border px-4 py-3 sm:px-6">
        <div role="group" aria-label="订单类型" className="flex items-center gap-2 text-sm"><span className="mr-1 text-muted">查看流程</span>{(['样品', '大货'] as const).map((value) => <button key={value} type="button" aria-pressed={orderType === value} onClick={() => { setOrderType(value); resetScroll() }} className={`rounded-control border px-4 py-1.5 font-medium ${orderType === value ? 'border-brand bg-brand-surface text-brand' : 'border-border text-text hover:bg-surface-muted'}`}>{value}</button>)}</div>
        <div role="group" aria-label="按角色查看" className="flex flex-wrap gap-2">{productionGuideRoles.map((item) => <button key={item.id} type="button" aria-pressed={role === item.id} onClick={() => { setRole(item.id); resetScroll() }} className={`rounded-full border px-3 py-1.5 text-sm ${role === item.id ? `${tone(item.id)} ring-2 ring-brand/30` : 'border-border text-muted hover:bg-surface-muted'}`}>{item.label}</button>)}</div>
      </div>
      <div ref={contentRef} data-guide-content className="min-h-0 overflow-y-auto overscroll-contain bg-surface-muted/50 p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 text-sm"><p className="font-medium text-ink">{role === 'all' ? `${orderType}完整主线` : `${roleLabel(role)}的办理步骤`}</p><span className="text-muted">{steps.length} 个步骤 · 编号对应完整流程</span></div>
        <nav aria-label="流程总览" className="mb-5 overflow-x-auto rounded-xl border border-border bg-surface p-3">
          <p className="mb-2 text-sm text-muted">横向查看流程 · 点击查看该步</p>
          <ol className="flex w-max items-center gap-2">{path.map((step, index) => {
            const Icon = icons[step.icon]
            return <li key={step.id} className="flex items-center gap-2"><button type="button" onClick={() => {
              setRole('all')
              window.requestAnimationFrame(() => dialogRef.current?.querySelector(`[data-guide-step="${step.id}"]`)?.scrollIntoView({ block: 'start' }))
            }} className={`flex w-36 flex-col gap-1 rounded-lg border px-3 py-2 text-left text-sm ${tone(step.role)}`}><span className="flex items-center gap-2"><Icon size={16} aria-hidden="true" /><span>{String(step.number).padStart(2, '0')} · {roleLabel(step.role)}</span></span><span className="font-medium">{step.title}</span></button>{index < path.length - 1 && <ArrowRight size={16} aria-hidden="true" className="text-muted" />}</li>
          })}</ol>
        </nav>
        <ol aria-label="线性生产流程">{steps.map((step) => <StepCard key={step.id} step={step} next={path[step.number]?.title} />)}</ol>
        <details className="mt-5 rounded-xl border border-border bg-surface p-4 text-sm leading-6 text-text"><summary className="cursor-pointer font-semibold text-ink">设计开发 / 本人兼任，怎么走？</summary><div className="mt-3 space-y-3">
          <p>本单业务员、跟单员为同一人时，直接从「跟单确认供应商」办理，订单类型、下单数量及适用的版种选择仍须补齐。</p>
          <p>设计开发从珠宝报价下单时，业务员与跟单员均为下单本人；跟单 SKU、跟单生产要求、最终确认图片分别跟随业务 SKU、业务生产要求、CAD图更新。显示为同步资料的项目，请维护来源资料。</p>
          <p>设计开发或报价员从「工费审核 → 新建工费单」建立的资料，从工费环节进入；提交审核前补齐跟单员、供应商和采购员。后续按工费审核、合同下单与影像步骤办理。</p>
        </div></details>
        <details className="mt-3 rounded-xl border border-border bg-surface p-4 text-sm leading-6 text-text"><summary className="cursor-pointer font-semibold text-ink">重做、退回、撤回和作废</summary><ul className="mt-3 space-y-3">
          <li>样品选择「重新做」 → 跟单选择<span className="font-medium">处理结果 <span className="text-danger">*</span></span>：可以重新提供样品 → 需要影像的单据由跟单重新提交产品影像，不需要的直接回到「业务确认样品」；确认退货 → 填写<span className="font-medium">原因 <span className="text-danger">*</span></span>后结束。</li>
          <li>跟单退回重新指派 → 填写<span className="font-medium">退回原因 <span className="text-danger">*</span></span>；仅适用仍在提交CAD图且允许重新指派的单据。</li>
          <li>跟单撤回供应商提交 → 填写<span className="font-medium">撤回理由 <span className="text-danger">*</span></span>；仅适用本地工费仍为报价处理、合同未下发的单据。</li>
          <li>设计开发填写作废原因后确认即作废，原单保留，无需跟单再次确认。普通业务员申请作废 → 填写<span className="font-medium">作废原因 <span className="text-danger">*</span></span> → 跟单确认；仍在业务指派跟单时，确认后直接作废并删除，无需跟单同意或填写原因。已作废单可由本单业务员通过「再次提交」保留资料新建，重新走流程。</li>
        </ul></details>
      </div>
      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-surface px-4 py-3 text-sm sm:px-6"><p className="text-muted">办理入口按本单当前环节、归属及权限开放。</p><UiButton onClick={onClose}>关闭</UiButton></footer>
    </section>
  </div>, document.body)
}

export function ProductionProcessGuide() {
  const [open, setOpen] = useState(false)
  return <><WorkspaceActionButton icon={BookOpen} onClick={() => setOpen(true)}>流程说明</WorkspaceActionButton>{open && <ProcessGuideDialog onClose={() => setOpen(false)} />}</>
}
