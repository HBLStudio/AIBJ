import { Check, UserRound, X } from 'lucide-react'
import { formatBeijingDateTime, formatBeijingMonthDayTime } from './dateTime'
import { PersonAvatar } from './PersonBadge'
import { quoteWorkflowStepDetails, type QuoteWorkflowActor, type QuoteWorkflowStepId, type QuoteWorkflowStepState } from './quoteWorkflowProgress'

type QuoteWorkflowProgressBarProps = {
  status: string
  submittedAt?: string | null
  reviewSubmittedAt?: string | null
  approvedAt?: string | null
  returnedAt?: string | null
  createdBy?: QuoteWorkflowActor | null
  submittedBy?: QuoteWorkflowActor | null
  approvedBy?: QuoteWorkflowActor | null
  returnedBy?: QuoteWorkflowActor | null
  quoter?: QuoteWorkflowActor | null
}

function nameClass(state: QuoteWorkflowStepState, stepId: QuoteWorkflowStepId) {
  if (state === 'pending') return 'text-[#b7c4c8]'
  if (stepId === 'returned') return 'text-[#a94a36]'
  return 'text-[#2a3c45]'
}

function metaClass(state: QuoteWorkflowStepState, stepId: QuoteWorkflowStepId) {
  if (state === 'pending') return 'text-[#d5dddc]'
  if (stepId === 'returned') return 'text-[#c45c48]'
  return 'text-[#8a9aa0]'
}

function connectorClass(state: QuoteWorkflowStepState) {
  return state === 'complete' ? 'bg-[#087f68]' : 'bg-[#e5ebec]'
}

function stepTime(value: string | number | Date | null | undefined) {
  const compact = formatBeijingMonthDayTime(value)
  const full = formatBeijingDateTime(value)
  return { compact, full, display: compact }
}

function emptyTone(state: QuoteWorkflowStepState, stepId: QuoteWorkflowStepId) {
  if (stepId === 'returned') return 'bg-[#fdecea] text-[#c45c48]'
  if (state === 'current') return 'bg-[#fff6e5] text-[#d39a2a]'
  return 'bg-[#f4f7f7] text-[#c5d3d0]'
}

function StepNode({
  person,
  state,
  stepId,
}: {
  person: QuoteWorkflowActor | null
  state: QuoteWorkflowStepState
  stepId: QuoteWorkflowStepId
}) {
  return (
    <span className="relative z-[1] grid size-7 shrink-0 place-items-center rounded-full bg-white">
      {person?.name ? (
        <PersonAvatar person={{ name: person.name, unionId: person.unionId, avatarUrl: person.avatarUrl }} size="sm" />
      ) : (
        <span className={`grid size-7 place-items-center rounded-full ${emptyTone(state, stepId)}`} aria-hidden="true">
          <UserRound size={14} />
        </span>
      )}
      {state === 'complete' ? (
        <span className="absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full bg-[#087f68] text-white shadow-[0_0_0_1.5px_white]">
          <Check size={9} strokeWidth={3} />
        </span>
      ) : null}
      {stepId === 'returned' ? (
        <span className="absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full bg-[#c45c48] text-white shadow-[0_0_0_1.5px_white]">
          <X size={9} strokeWidth={3} />
        </span>
      ) : null}
    </span>
  )
}

export function QuoteWorkflowProgressBar({
  status,
  submittedAt,
  reviewSubmittedAt,
  approvedAt,
  returnedAt,
  createdBy,
  submittedBy,
  approvedBy,
  returnedBy,
  quoter,
}: QuoteWorkflowProgressBarProps) {
  const progress = quoteWorkflowStepDetails({
    status,
    createdAt: submittedAt,
    submittedAt: reviewSubmittedAt,
    approvedAt,
    returnedAt,
    createdBy,
    submittedBy,
    approvedBy,
    returnedBy,
    quoter,
  })
  const times = progress.items.map((item) => stepTime(item.at))
  const captionParts = progress.items.map((item, index) => `${item.fullLabel} ${item.actor || '—'} ${times[index]?.full || '—'}`)
  const caption = `流程进度：${progress.label}；${captionParts.join('；')}`
  return (
    <div data-quote-workflow-progress={progress.label} className="w-full min-w-0" aria-label={caption} title={caption}>
      <ol className="m-0 grid list-none grid-cols-3 p-0">
        {progress.items.map((item, index) => {
          const time = times[index]!
          const last = index === progress.items.length - 1
          const primary = item.actor || item.label
          const secondary = item.actor
            ? (time.display ? `${item.label} ${time.display}` : item.label)
            : time.display || ''
          return (
            <li
              key={item.id}
              data-quote-workflow-step={item.id}
              data-quote-workflow-step-state={item.id === 'returned' ? 'returned' : item.state}
              data-quote-workflow-step-time={time.compact}
              data-quote-workflow-step-actor={item.actor}
              data-quote-workflow-avatar={item.person?.name ? 'true' : 'false'}
              className="min-w-0"
            >
              <div className="flex h-7 items-center">
                <span className={`h-px flex-1 ${index === 0 ? 'bg-transparent' : connectorClass(progress.states[index - 1]!)}`} />
                <StepNode person={item.person} state={item.state} stepId={item.id} />
                <span className={`h-px flex-1 ${last ? 'bg-transparent' : connectorClass(item.state)}`} />
              </div>
              <div className={`mt-0.5 truncate text-center text-[13px] font-medium leading-4 ${nameClass(item.state, item.id)}`}>{primary}</div>
              <div className={`truncate text-center text-[12px] leading-[15px] tabular-nums whitespace-nowrap ${metaClass(item.state, item.id)}`}>{secondary || '\u00a0'}</div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
