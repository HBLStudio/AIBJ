import { Check } from 'lucide-react'
import type { ProductionWorkflowStep } from '../../shared/production-workflow-steps'
import { formatBeijingDateTime } from './dateTime'
import { PersonAvatar } from './PersonBadge'
import type { ProductionWorkflowEvent } from './productionWorkspaceTypes'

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

function labelClass(state: ProductionWorkflowStep['state']) {
  if (state === 'current') return 'font-semibold text-brand-ink'
  if (state === 'done') return 'text-text'
  return 'text-subtle'
}

function StepMarker({ state }: { state: ProductionWorkflowStep['state'] }) {
  if (state === 'done') {
    return (
      <span className="relative z-[1] grid size-6 place-items-center rounded-full bg-brand text-white ring-4 ring-surface" aria-hidden="true">
        <Check size={13} strokeWidth={3} />
      </span>
    )
  }
  if (state === 'current') {
    return (
      <span className="relative z-[1] grid size-6 place-items-center rounded-full border-2 border-brand bg-surface ring-4 ring-brand-surface" aria-hidden="true">
        <span className="size-2 rounded-full bg-brand" />
      </span>
    )
  }
  return (
    <span className="relative z-[1] grid size-6 place-items-center rounded-full border border-border bg-surface ring-4 ring-surface" aria-hidden="true">
      <span className="size-1.5 rounded-full bg-border-strong" />
    </span>
  )
}

function Connector({ reached }: { reached: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`absolute top-6 -bottom-0.5 left-[11px] ${reached ? 'w-0.5 rounded-full bg-brand/30' : 'w-0 border-l-2 border-dashed border-border'}`}
    />
  )
}

function StepRow({ step, event, last }: { step: ProductionWorkflowStep; event?: ProductionWorkflowEvent; last: boolean }) {
  const current = step.state === 'current'
  const actorName = event?.actorName ?? '系统'
  return (
    <li
      aria-current={current ? 'step' : undefined}
      className="relative grid min-h-12 flex-1 grid-cols-[24px_minmax(0,1fr)] content-start gap-x-3 pb-2.5 last:min-h-6 last:flex-none last:pb-0"
    >
      {!last && <Connector reached={step.state === 'done'} />}
      <StepMarker state={step.state} />
      <div className="min-w-0">
        <span className={`block text-[13px] leading-[18px] ${labelClass(step.state)}`}>{step.label}</span>
        {event ? (
          <div className={`mt-0.5 flex flex-col text-[11px] leading-[15px] ${current ? 'text-muted' : 'text-subtle'}`}>
            <span className="inline-flex min-w-0 items-center gap-1.5 [&>span:first-child]:size-4">
              <PersonAvatar person={{ unionId: event.actorUnionId, name: actorName, avatarUrl: event.actorAvatarUrl }} size="xs" />
              <span className="truncate font-medium text-text" title={actorName}>{actorName}</span>
            </span>
            <time className="whitespace-nowrap tabular-nums" dateTime={event.createdAt}>{formatBeijingDateTime(event.createdAt)}</time>
          </div>
        ) : current ? (
          <span className="mt-0.5 block text-[11px] leading-[15px] text-brand">等待处理</span>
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
      className="shrink-0 border-b border-border bg-surface px-5 py-4 xl:flex xl:h-full xl:min-h-0 xl:w-56 xl:flex-col xl:overflow-hidden xl:rounded-panel xl:border xl:p-0 xl:shadow-panel"
      aria-label="生产流程进度"
    >
      <header className="hidden min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-4 py-3 xl:flex">
        <h2 className="text-sm font-semibold text-ink">流程状态</h2>
        <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">{doneCount} / {steps.length}</span>
      </header>

      <div className="hidden xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:overflow-y-auto xl:px-4 xl:py-4">
        <ol aria-label="生产流程时间线" className="flex flex-1 flex-col">
          {steps.map((step, index) => (
            <StepRow key={step.key} step={step} event={eventForStep(step, events)} last={index === steps.length - 1} />
          ))}
        </ol>
      </div>

      <div className="xl:hidden">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate text-sm font-semibold text-ink">当前：{active?.label ?? '流程状态'}</p>
          <span className="shrink-0 text-[11px] tabular-nums text-muted">{doneCount} / {steps.length}</span>
        </div>
        <div
          className="mt-2 flex gap-1"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={doneCount}
          aria-label="生产流程完成进度"
        >
          {steps.map((step) => (
            <span
              key={step.key}
              className={`h-1.5 flex-1 rounded-full ${step.state === 'done' ? 'bg-brand' : step.state === 'current' ? 'bg-brand/35' : 'bg-border'}`}
            />
          ))}
        </div>
        {activeEvent && (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
            <span className="inline-flex items-center gap-1.5 font-medium text-text">
              <PersonAvatar person={{ unionId: activeEvent.actorUnionId, name: activeEvent.actorName ?? '系统', avatarUrl: activeEvent.actorAvatarUrl }} size="xs" />
              {activeEvent.actorName ?? '系统'}
            </span>
            <time className="tabular-nums" dateTime={activeEvent.createdAt}>{formatBeijingDateTime(activeEvent.createdAt)}</time>
          </p>
        )}
      </div>
    </section>
  )
}
