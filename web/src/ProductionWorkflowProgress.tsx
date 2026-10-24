import { productionWorkflowStepEvent as eventForStep, type ProductionWorkflowStep } from '../../shared/production-workflow-steps'
import { formatBeijingDateTime, formatBeijingMonthDayTime } from './dateTime'
import { Check, X } from 'lucide-react'
import { PersonAvatar } from './PersonBadge'
import type { ProductionWorkflowEvent } from './productionWorkspaceTypes'

function labelClass(step: ProductionWorkflowStep) {
  if (step.tone === 'danger') return 'font-semibold text-danger'
  if (step.tone === 'warning') return 'font-semibold text-warning'
  const { state } = step
  if (state === 'current') return 'font-semibold text-brand-ink'
  if (state === 'done') return 'text-text'
  return 'text-subtle'
}

function StepMarker({ step }: { step: ProductionWorkflowStep }) {
  if (step.tone === 'danger') {
    if (step.state === 'done') {
      return <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full bg-danger text-white" aria-hidden="true">{step.marker === 'x' ? <X size={12} strokeWidth={3} /> : <Check size={12} strokeWidth={3} />}</span>
    }
    return <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full border-2 border-danger bg-danger-surface ring-4 ring-danger/10" aria-hidden="true"><span className="size-[5px] rounded-full bg-danger" /></span>
  }
  if (step.tone === 'warning') {
    if (step.state === 'done') {
      return <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full bg-warning text-white" aria-hidden="true">{step.marker === 'x' ? <X size={12} strokeWidth={3} /> : <Check size={12} strokeWidth={3} />}</span>
    }
    return <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full border-2 border-warning bg-warning-surface ring-4 ring-warning/10" aria-hidden="true"><span className="size-[5px] rounded-full bg-warning" /></span>
  }
  if (step.state === 'done') {
    return <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full bg-brand text-white" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>
  }
  if (step.state === 'current') {
    return (
      <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full border-2 border-brand bg-brand-surface ring-4 ring-brand/10" aria-hidden="true">
        <span className="size-[5px] rounded-full bg-brand" />
      </span>
    )
  }
  return (
    <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full border border-border bg-surface ring-4 ring-surface" aria-hidden="true">
      <span className="size-1.5 rounded-full bg-brand/25" />
    </span>
  )
}

function Connector({ step }: { step: ProductionWorkflowStep }) {
  return (
    <span
      aria-hidden="true"
      className={`absolute top-5 -bottom-1 left-[9px] w-0 border-l-2 ${step.tone === 'danger' ? 'border-solid border-danger' : step.tone === 'warning' ? 'border-solid border-warning' : step.state === 'done' ? 'border-solid border-brand' : 'border-dashed border-border'}`}
    />
  )
}

function StepRow({ step, event, last }: { step: ProductionWorkflowStep; event?: ProductionWorkflowEvent; last: boolean }) {
  const current = step.state === 'current'
  const actorName = event?.actorName ?? '系统'
  const fullTime = event ? formatBeijingDateTime(event.createdAt) : ''
  return (
    <li
      aria-current={current ? 'step' : undefined}
      className={`relative grid min-h-14 grid-cols-[20px_minmax(0,1fr)] content-start gap-x-3 ${last ? '' : 'pb-2'}`}
    >
      {!last && <Connector step={step} />}
      <StepMarker step={step} />
      <div className="min-w-0">
        <div className="flex items-baseline">
          <span className={`min-w-0 truncate text-sm leading-5 ${labelClass(step)}`}>{step.label}</span>
        </div>
        {event ? (
          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] leading-5">
            <PersonAvatar person={{ unionId: event.actorUnionId, name: actorName, avatarUrl: event.actorAvatarUrl }} size="sm" />
            <span className="min-w-0 truncate font-medium text-muted" title={actorName}>{actorName}</span>
            <time className="ml-auto shrink-0 tabular-nums text-subtle" dateTime={event.createdAt} title={fullTime}>
              <span aria-hidden="true">{formatBeijingMonthDayTime(event.createdAt)}</span>
              <span className="sr-only">{fullTime}</span>
            </time>
          </span>
        ) : null}
      </div>
    </li>
  )
}

export function ProductionWorkflowProgress({ steps, events = [] }: { steps: ProductionWorkflowStep[]; events?: ProductionWorkflowEvent[] }) {
  const currentStepIndex = steps.findIndex((step) => step.state === 'current')
  const lastDoneIndex = steps.reduce((last, step, index) => step.state === 'done' ? index : last, -1)
  const currentIndex = currentStepIndex >= 0 ? currentStepIndex : Math.max(lastDoneIndex, 0)
  const doneCount = steps.filter((step) => step.state === 'done').length
  const active = steps[currentIndex]
  const activeEvent = active ? eventForStep(active, events) : null

  return (
    <section
      className="shrink-0 border-b border-border bg-surface px-5 py-4 xl:flex xl:h-full xl:min-h-0 xl:w-72 xl:flex-col xl:overflow-hidden xl:rounded-panel xl:border xl:p-0 xl:shadow-panel"
      aria-label="生产流程进度"
    >
      <header className="hidden shrink-0 border-b border-border bg-surface px-4 py-3 xl:block">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">流程状态</h2>
          <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
            {doneCount}<span className="text-subtle"> / {steps.length}</span>
          </span>
        </div>
      </header>

      <div className="hidden xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:overflow-y-auto xl:px-4 xl:py-4">
        <ol aria-label="生产流程时间线" className="flex flex-col">
          {steps.map((step, index) => (
            <StepRow
              key={step.key}
              step={step}
              event={eventForStep(step, events)}
              last={index === steps.length - 1}
            />
          ))}
        </ol>
      </div>

      <div className="xl:hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] leading-4 text-muted">当前步骤</p>
            <p className="mt-0.5 truncate text-sm font-semibold text-ink">{active?.label ?? '流程状态'}</p>
            {activeEvent && (
              <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] text-muted">
                <PersonAvatar person={{ unionId: activeEvent.actorUnionId, name: activeEvent.actorName ?? '系统', avatarUrl: activeEvent.actorAvatarUrl }} size="sm" />
                <span className="truncate font-medium text-text">{activeEvent.actorName ?? '系统'}</span>
                <time className="shrink-0 tabular-nums" dateTime={activeEvent.createdAt}>{formatBeijingDateTime(activeEvent.createdAt)}</time>
              </p>
            )}
          </div>
          <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">{doneCount} / {steps.length}</span>
        </div>
        <div
          className="mt-3 flex gap-1"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={doneCount}
          aria-label="生产流程完成进度"
        >
          {steps.map((step) => (
            <span
              key={step.key}
              className={`h-1.5 flex-1 rounded-full ${step.tone === 'danger' ? 'bg-danger' : step.tone === 'warning' ? 'bg-warning' : step.state === 'done' ? 'bg-brand' : step.state === 'current' ? 'bg-brand/35' : 'bg-border'}`}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
