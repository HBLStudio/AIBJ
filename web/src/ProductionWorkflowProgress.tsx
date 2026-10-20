import { Check, Circle, Clock3 } from 'lucide-react'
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
  if (step.state === 'done') return 'text-text'
  return 'text-muted'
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

function StepList({ steps, events }: { steps: ProductionWorkflowStep[]; events: ProductionWorkflowEvent[] }) {
  return (
    <ol className="flex min-w-max items-start gap-0 pb-1 xl:min-w-0 xl:flex-col xl:items-stretch xl:gap-2 xl:pb-0">
      {steps.map((step, index) => (
        <li key={step.key} aria-current={step.state === 'current' ? 'step' : undefined} className="flex min-w-[132px] flex-1 items-start xl:min-w-0 xl:flex-none">
          <div className={`flex min-w-0 flex-col items-center text-center xl:w-full xl:items-stretch xl:rounded-md xl:border xl:p-2.5 xl:text-left ${step.state === 'current' ? 'xl:border-brand xl:bg-brand-surface/60' : 'xl:border-border xl:bg-surface'}`}>
            <div className="flex min-w-0 flex-col items-center xl:flex-row xl:gap-2.5">
            <span className={`grid size-7 shrink-0 place-items-center rounded-full border ${step.state === 'done' ? 'border-brand bg-brand text-white' : step.state === 'current' ? 'border-brand bg-brand-surface text-brand-deep' : 'border-border bg-surface text-muted'}`}>
              <StepIcon step={step} />
            </span>
            <span className={`mt-1.5 max-w-[120px] text-xs leading-4 xl:mt-0 xl:max-w-none ${stepLabelClass(step)}`}>{step.label}</span>
            </div>
            {(() => {
              const event = eventForStep(step, events)
              return event ? (
                <span className="mt-1.5 flex max-w-[132px] flex-col items-center text-[11px] leading-4 text-muted xl:ml-9 xl:max-w-none xl:items-start">
                  <time className="whitespace-nowrap tabular-nums xl:whitespace-normal" dateTime={event.createdAt}>{formatBeijingDateTime(event.createdAt)}</time>
                  <span className="mt-1 inline-flex max-w-full items-center gap-1.5 xl:mt-0.5">
                    <PersonAvatar person={{ unionId: event.actorUnionId, name: event.actorName ?? '系统', avatarUrl: event.actorAvatarUrl }} size="xs" />
                    <span className="truncate font-medium text-text" title={event.actorName ?? '系统'}>{event.actorName ?? '系统'}</span>
                  </span>
                </span>
              ) : null
            })()}
          </div>
          {index < steps.length - 1 && <span aria-hidden="true" className={`mt-3.5 h-px min-w-3 flex-1 xl:hidden ${step.state === 'done' ? 'bg-brand' : 'bg-border'}`} />}
        </li>
      ))}
    </ol>
  )
}

export function ProductionWorkflowProgress({ steps, events = [] }: { steps: ProductionWorkflowStep[]; events?: ProductionWorkflowEvent[] }) {
  const currentStepIndex = steps.findIndex((step) => step.state === 'current')
  const lastDoneIndex = steps.reduce((last, step, index) => step.state === 'done' ? index : last, -1)
  const currentIndex = currentStepIndex >= 0 ? currentStepIndex : Math.max(lastDoneIndex, 0)
  const doneCount = steps.filter((step) => step.state === 'done').length
  const active = steps[currentIndex]
  const remaining = Math.max(steps.length - doneCount - (active?.state === 'current' ? 1 : 0), 0)
  const activeEvent = active ? eventForStep(active, events) : null

  return (
    <section className="shrink-0 border-b border-border bg-surface px-5 py-4 xl:h-full xl:w-56 xl:overflow-y-auto xl:rounded-panel xl:border xl:p-3 xl:shadow-panel" aria-label="生产流程进度">
      <div className="hidden xl:block">
        <StepList steps={steps} events={events} />
      </div>
      <div className="relative xl:hidden">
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
            {activeEvent && <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted"><span className="inline-flex items-center gap-1.5 font-medium text-text"><PersonAvatar person={{ unionId: activeEvent.actorUnionId, name: activeEvent.actorName ?? '系统', avatarUrl: activeEvent.actorAvatarUrl }} size="xs" />{activeEvent.actorName ?? '系统'}</span><time className="tabular-nums" dateTime={activeEvent.createdAt}>{formatBeijingDateTime(activeEvent.createdAt)}</time></p>}
          </div>
        </div>
      </div>
    </section>
  )
}
