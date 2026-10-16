import { Check, Circle, Clock3, List } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ProductionWorkflowStep } from '../../shared/production-workflow-steps'
import { formatBeijingDateTime } from './dateTime'
import { PersonAvatar } from './PersonBadge'
import type { ProductionWorkflowEvent } from './productionWorkspaceTypes'

function StepIcon({ step }: { step: ProductionWorkflowStep }) {
  if (step.state === 'done') return <Check size={15} aria-hidden="true" />
  if (step.state === 'current') return <Clock3 size={15} aria-hidden="true" />
  return <Circle size={11} aria-hidden="true" />
}

function stepLabelClass(step: ProductionWorkflowStep) {
  if (step.state === 'current') return 'font-semibold text-[#0a6a58]'
  if (step.state === 'done') return 'text-[#40525b]'
  return 'text-[#607078]'
}

const stepActions: Record<string, string[]> = {
  'cad-submit': ['submit_cad', 'create', 'create_manual'],
  'cad-review': ['confirm_cad'],
  supplier: ['confirm_supplier'],
  labor: ['labor.approve'],
  contract: ['contract.export'],
  'sample-return': ['mark_sample_returned'],
  'sample-media': ['submit_sample_photos'],
  'sample-review': ['confirm_sample', 'confirm_remake'],
  void: ['void', 'confirm_void'],
}

function normalizedAction(event: ProductionWorkflowEvent) {
  return event.action.replace(/^production_order\./, '')
}

function eventForStep(step: ProductionWorkflowStep, events: ProductionWorkflowEvent[]) {
  const actions = stepActions[step.key] ?? []
  return events.slice().reverse().find((event) => {
    return actions.includes(normalizedAction(event)) || actions.includes(event.action)
  })
}

function latestStepEvent(steps: ProductionWorkflowStep[], events: ProductionWorkflowEvent[]) {
  const actions = new Set(Object.values(stepActions).flat())
  return events.slice().reverse().find((event) => actions.has(normalizedAction(event)) || actions.has(event.action))
    ?? steps.slice().reverse().map((step) => eventForStep(step, events)).find(Boolean)
}

function StepList({ steps, events }: { steps: ProductionWorkflowStep[]; events: ProductionWorkflowEvent[] }) {
  return (
    <ol className="flex min-w-max items-start gap-0 pb-1">
      {steps.map((step, index) => (
        <li key={step.key} aria-current={step.state === 'current' ? 'step' : undefined} className="flex min-w-[96px] flex-1 items-start">
          <div className="flex min-w-0 flex-col items-center text-center">
            <span className={`grid size-7 place-items-center rounded-full border ${step.state === 'done' ? 'border-[#087f68] bg-[#087f68] text-white' : step.state === 'current' ? 'border-[#087f68] bg-[#eaf8f3] text-[#0a6a58]' : 'border-[#cbd7d9] bg-white text-[#607078]'}`}>
              <StepIcon step={step} />
            </span>
            <span className={`mt-1.5 max-w-[96px] text-xs leading-4 ${stepLabelClass(step)}`}>{step.label}</span>
            {(() => {
              const event = eventForStep(step, events)
              return event ? (
              <span className="mt-1.5 flex max-w-[132px] flex-col items-center text-[11px] leading-4 text-muted">
                <time className="whitespace-nowrap tabular-nums" dateTime={event.createdAt}>{formatBeijingDateTime(event.createdAt)}</time>
                <span className="mt-1 inline-flex max-w-full items-center gap-1.5">
                  <PersonAvatar person={{ unionId: event.actorUnionId, name: event.actorName ?? '系统', avatarUrl: event.actorAvatarUrl }} size="xs" />
                  <span className="truncate font-medium text-text" title={event.actorName ?? '系统'}>{event.actorName ?? '系统'}</span>
                </span>
              </span>
              ) : null
            })()}
          </div>
          {index < steps.length - 1 && <span aria-hidden="true" className={`mt-3.5 h-px min-w-3 flex-1 ${step.state === 'done' ? 'bg-[#087f68]' : 'bg-[#dce5e6]'}`} />}
        </li>
      ))}
    </ol>
  )
}

export function ProductionWorkflowProgress({ steps, events = [] }: { steps: ProductionWorkflowStep[]; events?: ProductionWorkflowEvent[] }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const currentStepIndex = steps.findIndex((step) => step.state === 'current')
  const lastDoneIndex = steps.reduce((last, step, index) => step.state === 'done' ? index : last, -1)
  const currentIndex = currentStepIndex >= 0 ? currentStepIndex : Math.max(lastDoneIndex, 0)
  const doneCount = steps.filter((step) => step.state === 'done').length
  const active = steps[currentIndex]
  const remaining = Math.max(steps.length - doneCount - (active?.state === 'current' ? 1 : 0), 0)
  const latestEvent = latestStepEvent(steps, events)

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <section className="shrink-0 border-b border-border bg-surface px-5 py-4" aria-label="生产流程进度">
      <div className="hidden overflow-x-auto min-[1400px]:block">
        <StepList steps={steps} events={events} />
      </div>
      <div ref={rootRef} className="relative min-[1400px]:hidden">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-3 text-xs text-muted">
              <span>已完成 {doneCount} / {steps.length}</span>
              <span>剩余 {remaining}</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#e7eeec]" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount} aria-label="生产流程完成进度">
              <span className="block h-full rounded-full bg-brand transition-[width]" style={{ width: `${Math.min((doneCount / Math.max(steps.length, 1)) * 100, 100)}%` }} />
            </div>
            <p className="mt-2 truncate text-sm font-semibold text-ink">当前：{active?.label ?? '流程状态'}</p>
            {latestEvent && <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted"><span>最近操作</span><span className="inline-flex items-center gap-1.5 font-medium text-text"><PersonAvatar person={{ unionId: latestEvent.actorUnionId, name: latestEvent.actorName ?? '系统', avatarUrl: latestEvent.actorAvatarUrl }} size="xs" />{latestEvent.actorName ?? '系统'}</span><time className="tabular-nums" dateTime={latestEvent.createdAt}>{formatBeijingDateTime(latestEvent.createdAt)}</time></p>}
          </div>
          <button type="button" aria-label="查看完整流程" title="查看完整流程" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="grid size-9 shrink-0 place-items-center rounded-control border border-border bg-surface text-muted hover:border-[#8fbcb0] hover:text-brand">
            <List size={16} aria-hidden="true" />
          </button>
        </div>
        {open && <div role="dialog" aria-label="完整生产流程" className="ui-menu absolute inset-x-0 top-[calc(100%+8px)] z-20 overflow-x-auto rounded-panel border border-border bg-surface p-4 shadow-panel"><StepList steps={steps} events={events} /></div>}
      </div>
    </section>
  )
}
