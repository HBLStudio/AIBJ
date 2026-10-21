import { Check } from 'lucide-react'
import type { ProductionWorkflowStep } from '../../shared/production-workflow-steps'
import { formatBeijingDateTime, formatBeijingMonthDayTime } from './dateTime'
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

const phases = [
  { key: 'cad', label: 'CAD', stepKeys: ['cad-submit', 'cad-review'] },
  { key: 'prepare', label: '生产准备', stepKeys: ['supplier', 'labor', 'contract'] },
  { key: 'sample', label: '样品确认', stepKeys: ['sample-return', 'sample-media', 'sample-review'] },
] as const

function normalizedAction(event: ProductionWorkflowEvent) {
  return event.action.replace(/^production_order\./, '')
}

function eventForStep(step: ProductionWorkflowStep, events: ProductionWorkflowEvent[]) {
  const actions = stepActions[step.key] ?? []
  return events.slice().reverse().find((event) => {
    return actions.includes(normalizedAction(event)) || actions.includes(event.action)
  })
}

function groupSteps(steps: ProductionWorkflowStep[]) {
  const byKey = new Map(steps.map((step) => [step.key, step]))
  const grouped = new Set<string>()
  const groups: { key: string; label: string | null; steps: ProductionWorkflowStep[] }[] = []
  for (const phase of phases) {
    const members = phase.stepKeys.map((key) => byKey.get(key)).filter((step): step is ProductionWorkflowStep => Boolean(step))
    if (!members.length) continue
    for (const member of members) grouped.add(member.key)
    groups.push({ key: phase.key, label: phase.label, steps: members })
  }
  const tail = steps.filter((step) => !grouped.has(step.key))
  if (tail.length) groups.push({ key: 'tail', label: null, steps: tail })
  return groups
}

function labelClass(state: ProductionWorkflowStep['state']) {
  if (state === 'current') return 'font-semibold text-brand-ink'
  if (state === 'done') return 'text-text'
  return 'text-subtle'
}

function StepMarker({ step, index }: { step: ProductionWorkflowStep; index: number }) {
  if (step.state === 'done') {
    return (
      <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full bg-brand text-white ring-4 ring-surface" aria-hidden="true">
        <Check size={11} strokeWidth={3.5} />
      </span>
    )
  }
  if (step.state === 'current') {
    return (
      <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full border-2 border-brand bg-brand-surface ring-4 ring-brand/10" aria-hidden="true">
        <span className="size-[5px] rounded-full bg-brand" />
      </span>
    )
  }
  return (
    <span className="relative z-[1] mt-[-1px] grid size-5 place-items-center rounded-full border border-border bg-surface text-[10px] font-medium tabular-nums text-subtle ring-4 ring-surface" aria-hidden="true">
      {index + 1}
    </span>
  )
}

function Connector({ reached }: { reached: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`absolute top-5 -bottom-1 left-[11px] ${reached ? 'w-0.5 rounded-full bg-brand/25' : 'w-0 border-l-2 border-dashed border-border'}`}
    />
  )
}

function StepRow({ step, index, event, last }: { step: ProductionWorkflowStep; index: number; event?: ProductionWorkflowEvent; last: boolean }) {
  const current = step.state === 'current'
  const actorName = event?.actorName ?? '系统'
  return (
    <li
      aria-current={current ? 'step' : undefined}
      className="relative grid grid-cols-[24px_minmax(0,1fr)] content-start gap-x-3 pb-2"
    >
      {!last && <Connector reached={step.state === 'done'} />}
      <StepMarker step={step} index={index} />
      <div className="min-w-0">
        <div className="flex items-baseline gap-1.5">
          <span className={`min-w-0 truncate text-[13px] leading-[18px] ${labelClass(step.state)}`}>{step.label}</span>
          {current && (
            <span className="shrink-0 rounded-full bg-brand-surface px-1.5 text-[10px] font-medium leading-4 text-brand">进行中</span>
          )}
        </div>
        {event ? (
          <span className="mt-px flex min-w-0 items-center gap-1 text-[11px] leading-[15px]">
            <span className="min-w-0 truncate font-medium text-muted" title={actorName}>{actorName}</span>
            <span aria-hidden="true" className="shrink-0 text-border-strong">·</span>
            <time className="shrink-0 tabular-nums text-subtle" dateTime={event.createdAt}>
              <span aria-hidden="true">{formatBeijingMonthDayTime(event.createdAt)}</span>
              <span className="sr-only">{formatBeijingDateTime(event.createdAt)}</span>
            </time>
          </span>
        ) : current ? (
          <span className="mt-px block text-[11px] leading-[15px] text-subtle">等待处理</span>
        ) : null}
      </div>
    </li>
  )
}

function GroupRule({ label }: { label: string }) {
  return (
    <li role="presentation" className="flex items-center gap-2 pb-1.5 pt-3 first:pt-0">
      <span className="text-[10px] font-semibold leading-4 tracking-[0.08em] text-subtle">{label}</span>
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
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
  const groups = groupSteps(steps)
  const indexOf = new Map(steps.map((step, index) => [step.key, index]))

  return (
    <section
      className="shrink-0 border-b border-border bg-surface px-5 py-4 xl:flex xl:h-full xl:min-h-0 xl:w-56 xl:flex-col xl:overflow-hidden xl:rounded-panel xl:border xl:p-0 xl:shadow-panel"
      aria-label="生产流程进度"
    >
      <header className="hidden shrink-0 border-b border-border bg-surface px-4 pb-3 pt-3.5 xl:block">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink">流程状态</h2>
          <span className="text-[11px] font-medium tabular-nums text-muted">
            {doneCount}<span className="text-subtle"> / {steps.length}</span>
          </span>
        </div>
        <div aria-hidden="true" className="mt-2 flex gap-[3px]">
          {steps.map((step) => (
            <span
              key={step.key}
              className={`h-[3px] flex-1 rounded-full ${step.state === 'done' ? 'bg-brand' : step.state === 'current' ? 'bg-brand/35' : 'bg-border'}`}
            />
          ))}
        </div>
      </header>

      <div className="hidden xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:overflow-y-auto xl:px-4 xl:py-4">
        <ol aria-label="生产流程时间线" className="flex flex-col">
          {groups.map((group, groupIndex) => (
            <li key={group.key} role="presentation" className={group.label ? undefined : 'mt-1 border-t border-border pt-2 first:mt-0 first:border-t-0 first:pt-0'}>
              <ol className="flex flex-col">
                {group.label && <GroupRule label={group.label} />}
                {group.steps.map((step, stepIndex) => (
                  <StepRow
                    key={step.key}
                    step={step}
                    index={indexOf.get(step.key) ?? 0}
                    event={eventForStep(step, events)}
                    last={stepIndex === group.steps.length - 1}
                  />
                ))}
              </ol>
            </li>
          ))}
        </ol>
      </div>

      <div className="xl:hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] leading-4 text-muted">当前步骤</p>
            <p className="mt-0.5 truncate text-sm font-semibold text-ink">{active?.label ?? '流程状态'}</p>
            {activeEvent && (
              <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                <PersonAvatar person={{ unionId: activeEvent.actorUnionId, name: activeEvent.actorName ?? '系统', avatarUrl: activeEvent.actorAvatarUrl }} size="xs" />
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
              className={`h-1.5 flex-1 rounded-full ${step.state === 'done' ? 'bg-brand' : step.state === 'current' ? 'bg-brand/35' : 'bg-border'}`}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
