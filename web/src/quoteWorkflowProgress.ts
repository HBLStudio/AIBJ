export type QuoteWorkflowStepId = 'created' | 'submitted' | 'approved' | 'returned'
export type QuoteWorkflowStepState = 'complete' | 'current' | 'pending'

export type QuoteWorkflowStep = {
  id: QuoteWorkflowStepId
  label: string
  fullLabel: string
}

export type QuoteWorkflowProgress = {
  currentIndex: number
  returned: boolean
  label: string
  steps: QuoteWorkflowStep[]
  states: QuoteWorkflowStepState[]
}

const createdStep: QuoteWorkflowStep = { id: 'created', label: '创建', fullLabel: '创建' }
const submittedStep: QuoteWorkflowStep = { id: 'submitted', label: '提交', fullLabel: '提交' }
const approvedStep: QuoteWorkflowStep = { id: 'approved', label: '通过', fullLabel: '审核通过' }
const returnedStep: QuoteWorkflowStep = { id: 'returned', label: '退回', fullLabel: '退回业务' }

export function quoteWorkflowProgress(status: string): QuoteWorkflowProgress {
  const normalized = status.trim()
  const returned = normalized === '退回业务' || normalized === 'returned'
  const approved = normalized === '审核通过' || normalized === 'approved'
  const inReview = normalized === '报价审核' || normalized === 'quote_review'
  const steps = [createdStep, submittedStep, returned ? returnedStep : approvedStep]
  const currentIndex = approved || returned || inReview ? 2 : 1
  const states = steps.map((_, index): QuoteWorkflowStepState => {
    if (approved) return 'complete'
    if (index < currentIndex) return 'complete'
    if (index === currentIndex) return 'current'
    return 'pending'
  })
  return {
    currentIndex,
    returned,
    label: returned ? '退回业务' : approved ? '审核通过' : inReview ? '报价审核' : '业务确认',
    steps,
    states,
  }
}

export type QuoteWorkflowActor = {
  name?: string | null
  unionId?: string | null
  avatarUrl?: string | null
}

export type QuoteWorkflowStepDetail = QuoteWorkflowStep & {
  state: QuoteWorkflowStepState
  at: string | number | Date | null
  actor: string
  person: QuoteWorkflowActor | null
}

function namedActor(actor?: QuoteWorkflowActor | null): QuoteWorkflowActor | null {
  const name = actor?.name?.trim() ?? ''
  if (!name) return null
  return {
    name,
    unionId: actor?.unionId?.trim() || null,
    avatarUrl: actor?.avatarUrl || null,
  }
}

export function quoteWorkflowStepDetails(input: {
  status: string
  createdAt?: string | number | Date | null
  submittedAt?: string | number | Date | null
  approvedAt?: string | number | Date | null
  returnedAt?: string | number | Date | null
  createdBy?: QuoteWorkflowActor | null
  submittedBy?: QuoteWorkflowActor | null
  approvedBy?: QuoteWorkflowActor | null
  returnedBy?: QuoteWorkflowActor | null
  quoter?: QuoteWorkflowActor | null
}): QuoteWorkflowProgress & { items: QuoteWorkflowStepDetail[] } {
  const progress = quoteWorkflowProgress(input.status)
  const created = namedActor(input.createdBy)
  const submittedDone = Boolean(input.submittedAt) || progress.states[1] === 'complete'
  const submitted = namedActor(input.submittedBy) ?? (submittedDone ? created : null)
  const approvedDone = !progress.returned && progress.states[2] === 'complete'
  const approved = namedActor(input.approvedBy) ?? (approvedDone ? namedActor(input.quoter) : null)
  const returned = namedActor(input.returnedBy)
  const items = progress.steps.map((step, index): QuoteWorkflowStepDetail => {
    const person = step.id === 'created' ? created : step.id === 'submitted' ? submitted : step.id === 'returned' ? returned : approved
    const at = step.id === 'created' ? input.createdAt : step.id === 'submitted' ? input.submittedAt : step.id === 'returned' ? input.returnedAt : input.approvedAt
    return { ...step, state: progress.states[index]!, at: at ?? null, actor: person?.name ?? '', person }
  })
  return { ...progress, items }
}
