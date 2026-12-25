import { normalizeProductionStatus } from './production-workspace-views.js'
import type { ProductionWorkflowStatus } from './production-order-workflow.js'
import { productionCadWasVoided, productionEventAction, productionSampleWasReturned, productionWorkflowStepEvent, productionWorkflowStepReached, type ProductionWorkflowEventFacts } from './production-workflow-events.js'
export { productionWorkflowStepEvent } from './production-workflow-events.js'

export type ProductionWorkflowStep = {
  key: string
  label: string
  state: 'done' | 'current' | 'upcoming'
  tone?: 'warning' | 'danger'
  marker?: 'x'
  phase?: 'sample' | 'bulk'
  cycle?: number
}

export type ProductionWorkflowReturnTarget = {
  key: string
  label: string
  status: ProductionWorkflowStatus
}

type WorkflowDefinition = {
  key: string
  label: string
  statuses: readonly string[]
  phase?: 'sample' | 'bulk'
  cycle?: number
}

type ProductionWorkflowStepOptions = {
  workflowEntry?: string | null
  createMethod?: string | null
  hasCadImages?: boolean
  cadResult?: string | null
  sampleResult?: string | null
  remakeResult?: string | null
  needsMold?: boolean | null
  needsCadConfirmation?: boolean | null
  needsProductImages?: boolean | null
  sourceNeedsProductImages?: boolean | null
  skipLaborConfirmation?: boolean
  sourceSkipLaborConfirmation?: boolean | null
  laborStatus?: string | null
  workflowEvents?: readonly ProductionWorkflowEventFacts[]
}

const stepDefinitions = [
  { key: 'handler-assign', label: '业务指派跟单', statuses: ['待指派跟单员'] },
  { key: 'cad-submit', label: '跟单提交CAD图', statuses: ['待提交CAD'] },
  { key: 'cad-review', label: '业务确认CAD图', statuses: ['待确认CAD'] },
  { key: 'supplier', label: '跟单确认供应商', statuses: ['待确认供应商'] },
  { key: 'labor', label: '等待工费审核', statuses: ['工费确认中'] },
  { key: 'contract', label: '等待合同下单', statuses: ['待合同下单'] },
  { key: 'mold-media', label: '跟单提交版种影像', statuses: ['待提交模具影像'] },
  { key: 'mold-review', label: '业务确认版种影像', statuses: ['待确认模具影像'] },
  { key: 'sample-media', label: '跟单提交产品影像', statuses: ['待提交样品图'] },
  { key: 'sample-review', label: '业务确认样品', statuses: ['待确认样品', '待重新做判断'] },
  { key: 'complete', label: '完成', statuses: ['已完成'] },
] as const

function baseStepKey(key: string) {
  return key.replace(/^bulk-/, '').replace(/-\d+$/, '')
}

function eventInPhase(event: ProductionWorkflowEventFacts, phase?: 'sample' | 'bulk') {
  return phase ? event.phase === phase : event.phase == null
}

function expandSampleCycles(
  definitions: readonly WorkflowDefinition[],
  events: readonly ProductionWorkflowEventFacts[],
  phase?: 'sample' | 'bulk',
) {
  const phaseEvents = events.filter((event) => eventInPhase(event, phase))
  const rounds: Array<{ outcome: string | null }> = [{ outcome: null }]
  for (const event of phaseEvents) {
    const action = event.action.replace(/^production_order\./, '').split(':')[0]
    if (action === 'confirm_sample') {
      if (rounds[rounds.length - 1]!.outcome !== null) rounds.push({ outcome: null })
      rounds[rounds.length - 1]!.outcome = event.sampleResult ?? null
      if (event.sampleResult === '退回重交影像') rounds.push({ outcome: null })
    } else if (action === 'confirm_remake' && event.remakeResult === '可以重新提供样品') {
      rounds.push({ outcome: null })
    }
  }
  const cycleCount = rounds.length
  const showCycleLabels = cycleCount > 1 || rounds.some((round) => round.outcome === '重新做')
  const expanded: WorkflowDefinition[] = []
  for (let index = 0; index < definitions.length; index += 1) {
    const definition = definitions[index]
    const key = baseStepKey(definition.key)
    if (key !== 'sample-media') {
      if (key === 'sample-review' && definitions[index - 1] && baseStepKey(definitions[index - 1]!.key) === 'sample-media') continue
      expanded.push(definition)
      continue
    }
    const review = definitions[index + 1]
    for (let cycle = 1; cycle <= cycleCount; cycle += 1) {
      const round = rounds[cycle - 1]
      expanded.push({
        ...definition,
        key: cycle === 1 ? definition.key : `${definition.key}-${cycle}`,
        ...(showCycleLabels ? { label: `${definition.label}（第${cycle}轮）` } : {}),
        ...(cycle > 1 ? { cycle } : {}),
      })
      if (review && round?.outcome === '重新做') {
        expanded.push({
          ...review,
          key: cycle === 1 ? review.key : `${review.key}-${cycle}`,
          ...(showCycleLabels ? { label: `${review.label}（第${cycle}轮）` } : {}),
          ...(cycle > 1 ? { cycle } : {}),
        })
        expanded.push({
          key: cycle === 1 ? 'sample-remake' : `sample-remake-${cycle}`,
          label: '跟单确认是否重做',
          statuses: ['待重新做判断'],
          ...(review.phase ? { phase: review.phase } : {}),
          ...(cycle > 1 ? { cycle } : {}),
        })
      } else if (review) {
        expanded.push({
          ...review,
          key: cycle === 1 ? review.key : `${review.key}-${cycle}`,
          ...(showCycleLabels ? { label: `${review.label}（第${cycle}轮）` } : {}),
          ...(cycle > 1 ? { cycle } : {}),
        })
      }
    }
  }
  return expanded
}

function currentCycleStepIndex(
  definitions: readonly WorkflowDefinition[],
  status: string,
  events: readonly ProductionWorkflowEventFacts[],
  phase?: 'sample' | 'bulk',
) {
  const phaseMatches = (definition: WorkflowDefinition) => definition.phase === phase
  const candidates = (key: string) => definitions
    .map((definition, index) => ({ definition, index }))
    .filter(({ definition }) => phaseMatches(definition) && baseStepKey(definition.key) === key)
  if (status === '待重新做判断') {
    const remake = candidates('sample-remake')
    if (remake.length) return remake.at(-1)!.index
    const review = candidates('sample-review')
    if (review.length && events.every((event) => !eventInPhase(event, phase))) return review.at(-1)!.index
  }
  if (status === '待提交样品图') {
    const media = candidates('sample-media')
    if (media.length) return media.at(-1)!.index
  }
  if (status === '待确认样品') {
    const review = candidates('sample-review')
    if (review.length) return review.at(-1)!.index
  }
  return definitions.findIndex((definition) => phaseMatches(definition) && definition.statuses.includes(status))
}

function phaseSteps(phase: 'sample' | 'bulk', options: { needsMold?: boolean | null; skipLaborConfirmation?: boolean } = {}) {
  const definitions = stepDefinitions.filter((step) => {
    if (phase === 'sample') return !step.key.startsWith('mold-') && step.key !== 'complete'
    return step.key === 'supplier' || step.key === 'labor' || step.key === 'contract' || step.key.startsWith('mold-')
      || step.key === 'sample-media' || step.key === 'sample-review' || step.key === 'complete'
  })
  return definitions
    .filter((step) => (phase === 'sample' || options.needsMold === true || !step.key.startsWith('mold-'))
      && (!options.skipLaborConfirmation || step.key !== 'labor'))
    .map((step) => ({
      ...step,
      key: phase === 'sample' ? step.key : `bulk-${step.key}`,
      phase,
      label: phase === 'bulk' && step.key.startsWith('sample-')
        ? step.key === 'sample-media' ? '跟单提交产品影像' : '业务确认大货'
        : step.label,
    }))
}

export function productionWorkflowSteps(status: string, orderType: string | null, options: ProductionWorkflowStepOptions = {}): ProductionWorkflowStep[] {
  status = normalizeProductionStatus(status)
  const closed = status === '已结单'
  const closePending = status === '结单待审核'
  const history = options.workflowEvents ?? []
  const lastUpdate = history.slice().reverse().find((event) => event.phase !== 'sample' && productionEventAction(event) === 'contract_update_labor')
  const resetIndex = lastUpdate ? history.lastIndexOf(lastUpdate) : -1
  const events = resetIndex < 0 ? history : history.filter((event, index) => index >= resetIndex || event.phase === 'sample'
    || !['submit_mold_photos', 'confirm_mold', 'submit_sample_photos', 'confirm_sample', 'confirm_remake'].includes(productionEventAction(event)))
  const lastMoldSubmission = events.filter((event) => event.phase !== 'sample' && productionEventAction(event) === 'submit_mold_photos').at(-1)
  const legacyMoldFlow = lastMoldSubmission?.afterStatus === '待确认样品'
    && ['待确认样品', '待重新做判断', '待提交样品图', '已完成', '已结单', '待确认作废', '已作废'].includes(status)
  const withMoldHistory = (definitions: readonly WorkflowDefinition[]): WorkflowDefinition[] => definitions
    .filter((step) => !legacyMoldFlow || baseStepKey(step.key) !== 'mold-review')
    .map((step) => legacyMoldFlow && baseStepKey(step.key) === 'mold-media' ? { ...step, label: '业务提交版种影像' } : step)
  const cadEventNames = new Set(['production_order.submit_cad', 'production_order.confirm_cad', 'submit_cad', 'confirm_cad'])
  const hasCadEvent = options.workflowEvents?.some((event) => cadEventNames.has(event.action)) ?? false
  const cadPathSkipped = options.createMethod === 'sample_to_bulk'
    && status !== '待提交CAD'
    && status !== '待确认CAD'
    && !hasCadEvent
  const cadPathIncluded = !cadPathSkipped
  const applicableDefinitions = withMoldHistory((orderType === '样品' || orderType === '大货'
    ? stepDefinitions.map((step) => orderType === '大货' && step.key.startsWith('sample-')
      ? { ...step, label: step.key === 'sample-media' ? '跟单提交产品影像' : '业务确认大货' }
      : step)
    : stepDefinitions.filter((step) => !step.key.startsWith('sample-'))
  ).filter((step) => (options.workflowEntry !== 'labor' || !['handler-assign', 'cad-submit', 'cad-review', 'supplier'].includes(step.key)
      || (step.key === 'supplier' && (status === '待确认供应商' || options.workflowEvents?.some((event) => event.action === 'production_order.confirm_supplier'))))
    && ((orderType === '大货' && options.needsMold === true) || !step.key.startsWith('mold-'))
    && (!options.skipLaborConfirmation || step.key !== 'labor')
    && (options.needsCadConfirmation !== false || !['cad-submit', 'cad-review'].includes(step.key))
    && (cadPathIncluded || !['cad-submit', 'cad-review'].includes(step.key))))
  const voided = status === '已作废' || status === '待确认作废'
  const sampleToBulk = options.createMethod === 'sample_to_bulk'
  const expandProductSteps = (steps: readonly WorkflowDefinition[], needsImages: boolean | null | undefined, product: string, phase?: 'sample' | 'bulk') => {
    if (needsImages !== false) return expandSampleCycles(steps, events, phase)
    const mediaLabel = '跟单直接入库'
    const hasLegacyReview = (
      phase === 'sample'
      || ((!phase || phase === (product === '大货' ? 'bulk' : 'sample')) && status === '待确认样品')
      || events.some((event) => eventInPhase(event, phase) && productionEventAction(event) === 'confirm_sample')
    )
    const renamedSteps = steps.map((step) => {
      if (baseStepKey(step.key) === 'sample-media') return { ...step, label: mediaLabel }
      if (baseStepKey(step.key) === 'sample-review' && hasLegacyReview) {
        return { ...step, label: phase === 'sample' ? '业务确认样品' : product === '大货' ? '业务办理大货结果' : '业务办理样品结果' }
      }
      return step
    })
    return expandSampleCycles(renamedSteps, events, phase)
      .filter((step) => !(!hasLegacyReview && baseStepKey(step.key) === 'sample-review'))
  }
  const sampleSteps = expandProductSteps(phaseSteps('sample', { skipLaborConfirmation: options.sourceSkipLaborConfirmation === true }), options.sourceNeedsProductImages, '样品', 'sample')
  const bulkSteps = expandProductSteps(withMoldHistory(phaseSteps('bulk', options)), options.needsProductImages, '大货', 'bulk')
  const expandedApplicableDefinitions = expandProductSteps(applicableDefinitions, options.needsProductImages, orderType === '大货' ? '大货' : '样品')
  const definitions = sampleToBulk
    ? [...sampleSteps, ...bulkSteps]
    : expandedApplicableDefinitions
  const samplePhaseLength = sampleSteps.length
  const currentIndex = currentCycleStepIndex(expandedApplicableDefinitions, status, events)
  const bulkCurrentIndex = currentCycleStepIndex(bulkSteps, status, events, 'bulk')
  const steps: ProductionWorkflowStep[] = definitions.map((step, index) => {
    const phaseStart = sampleToBulk && index >= samplePhaseLength ? samplePhaseLength : 0
    const phaseIndex = sampleToBulk ? index - phaseStart : index
    const phaseCurrentIndex = sampleToBulk && phaseStart > 0
      ? bulkCurrentIndex
      : currentIndex
    const laborLabel = status === '工费确认中' && baseStepKey(step.key) === 'labor' && options.laborStatus !== undefined
      ? options.laborStatus === '报价处理' || options.laborStatus === '退回报价' ? '报价处理工费' : options.laborStatus === '老板审核' ? '老板审核工费' : '工费确认中'
      : step.label
    const label = closed && baseStepKey(step.key) === 'complete'
      ? '已结单'
      : closePending && baseStepKey(step.key) === 'complete' ? '结单待审核'
      : status === '待重新做判断' && phaseIndex === phaseCurrentIndex && (!sampleToBulk || phaseStart > 0) && step.key.endsWith('sample-review') ? '跟单确认是否重做' : laborLabel
    const state: ProductionWorkflowStep['state'] = voided
      ? 'upcoming'
      : sampleToBulk && phaseStart === 0
        ? 'done'
      : status === '已完成' || status === '已结单' || closePending
        ? 'done'
        : phaseIndex === phaseCurrentIndex
          ? 'current'
          : phaseCurrentIndex >= 0 && phaseIndex < phaseCurrentIndex
            ? 'done'
            : 'upcoming'
    const phase = sampleToBulk ? index < samplePhaseLength ? 'sample' as const : 'bulk' as const : undefined
    const completed = { key: step.key, label, state, ...(phase ? { phase } : {}), ...(step.cycle ? { cycle: step.cycle } : {}) }
    if (closePending && baseStepKey(step.key) === 'complete') {
      return { ...completed, state: 'current' as const, tone: 'warning' as const }
    }
    if (step.key.endsWith('cad-review') && phase !== 'sample' && options.cadResult === '重画') {
      return { ...completed, state: 'done' as const, tone: 'warning' as const, marker: 'x' as const }
    }
    if (step.key.endsWith('sample-review')) {
      const event = productionWorkflowStepEvent(completed, events)
      const hasReviewHistory = events.some((candidate) => eventInPhase(candidate, phase) && productionEventAction(candidate) === 'confirm_sample')
      const result = event?.sampleResult ?? event?.remakeResult
        ?? (hasReviewHistory ? null : options.sampleResult ?? options.remakeResult)
      if (productionSampleWasReturned(event, result)) {
        const pendingRemakeDecision = state === 'current'
        return { ...completed, state: pendingRemakeDecision ? 'current' as const : 'done' as const, tone: 'warning' as const, marker: 'x' as const }
      }
      if (state === 'current' && label === '跟单确认是否重做') {
        return { ...completed, tone: 'warning' as const, marker: 'x' as const }
      }
    }
    if (baseStepKey(step.key) === 'sample-remake') {
      const event = productionWorkflowStepEvent(completed, events)
      if (state === 'current' || event?.remakeResult === '可以重新提供样品') {
        return { ...completed, tone: 'warning' as const, marker: 'x' as const }
      }
    }
    return completed
  })
  if (voided) {
    const events = options.workflowEvents ?? []
    const lastTerminalEvent = events.filter((event) => {
      if (event.phase === 'sample') return false
      const action = productionEventAction(event)
      return (action === 'void' && event.afterStatus === '已作废')
        || action === 'confirm_void'
        || (action === 'confirm_remake' && (event.remakeResult === '确认退货' || event.afterStatus === '已作废' || event.action.endsWith(':确认退货')))
    }).at(-1)
    const returned = status === '已作废' && (
      options.remakeResult === '确认退货'
      || (options.remakeResult === undefined && lastTerminalEvent != null && productionEventAction(lastTerminalEvent) === 'confirm_remake')
    )
    const lastCompletedIndex = steps.reduce((last, step, index) => {
      return productionWorkflowStepReached(step, events) ? index : last
    }, sampleToBulk ? samplePhaseLength - 1 : -1)
    const completedSteps = steps.slice(0, lastCompletedIndex + 1).map((step) => {
      const cadEvent = step.key.endsWith('cad-review') ? productionWorkflowStepEvent(step, events) : undefined
      if (productionCadWasVoided(cadEvent, step.phase === 'sample' ? undefined : options.cadResult)) {
        return { ...step, state: 'done' as const, tone: status === '待确认作废' ? 'warning' as const : 'danger' as const, marker: 'x' as const }
      }
      return { ...step, state: 'done' as const }
    })
    return [
      ...completedSteps,
      ...(events.some((event) => event.phase !== 'sample' && productionEventAction(event) === 'void' && event.afterStatus === '待确认作废')
        ? [{ key: 'void-request', label: '业务申请作废', state: 'done' as const, tone: 'warning' as const, marker: 'x' as const }]
        : []),
      {
        key: 'void',
        label: status === '待确认作废' ? '跟单确认是否作废' : returned ? '已退货' : '已作废',
        state: status === '已作废' ? 'done' as const : 'current' as const,
        tone: status === '待确认作废' ? 'warning' as const : 'danger' as const,
        marker: 'x' as const,
      },
    ]
  }
  if (resetIndex >= 0 && ['工费确认中', '待合同下单'].includes(status)) {
    return steps.filter((step) => step.phase === 'sample' || !['mold-media', 'mold-review', 'sample-media', 'sample-review', 'sample-remake', 'complete'].includes(baseStepKey(step.key)))
  }
  return steps
}

export function productionWorkflowReturnTargets(status: string, orderType: string | null, options: ProductionWorkflowStepOptions = {}): ProductionWorkflowReturnTarget[] {
  const currentStatus = normalizeProductionStatus(status)
  if (currentStatus !== '待提交CAD' || options.needsCadConfirmation === false
    || ['sample_to_bulk', 'excel', 'price_increase'].includes(options.createMethod ?? '')) return []
  const assignment = productionWorkflowSteps(currentStatus, orderType, options)
    .find((step) => step.key === 'handler-assign' && step.state === 'done')
  return assignment ? [{ key: assignment.key, label: assignment.label, status: '待指派跟单员' }] : []
}

export function productionStepDescription(status: string, orderType?: string | null, options: { skipLaborConfirmation?: boolean; needsProductImages?: boolean; remakeResult?: string | null } = {}): string {
  status = normalizeProductionStatus(status)
  if (status === '已作废' && options.remakeResult === '确认退货') return '此生产单已确认退货，流程已终止。'
  if (status === '待合同下单' && options.skipLaborConfirmation) return '已跳过工费审核，请在合同下单工作台完成下单。'
  if (options.needsProductImages === false && status === '待提交样品图') {
    const product = orderType === '大货' ? '大货' : orderType === '样品' ? '样品' : '产品'
    return `本单无需提交产品影像，跟单确认${product}就绪后可直接入库发货并完成生产单，无需再经业务确认。`
  }
  if (options.needsProductImages === false && status === '待确认样品') return `本单不需要提供产品影像，请业务员继续办理${orderType === '大货' ? '大货' : '样品'}结果。`
  if (options.needsProductImages === false && status === '待确认模具影像') return '查看跟单提交的版种照片；如有视频一并查看，确认后由跟单直接办理大货入库，本单不需要提供产品影像。'
  if (orderType === '大货') {
    const bulkDescriptions: Record<string, string> = {
      待提交模具影像: '使用手机拍摄版种照片，视频可选，并提交给业务员确认。',
      待确认模具影像: '查看跟单提交的版种照片；如有视频一并查看，确认后由跟单提交产品影像。',
      待提交样品图: '使用手机拍摄大货照片，视频可选，并提交给业务员确认。',
      待确认样品: '查看大货影像并确认入库发货；影像有误时可退回跟单重新提交。',
      待重新做判断: '确认大货是否重新制作或退货。',
    }
    if (bulkDescriptions[status]) return bulkDescriptions[status]
  }
  const descriptions: Record<string, string> = {
    待指派跟单员: '业务员选择跟单员并提交后，跟单员即可开始处理生产单。',
    待提交CAD: '上传CAD图后提交，业务员会在下一步确认。',
    待确认CAD: '查看跟单提交的CAD图，确认可生产或退回重画；如需取消生产，可单独申请作废。',
    待确认供应商: '确认供应商、报价员，以及是否需要进行工费审核。',
    工费确认中: '此单正在工费审核工作台处理。',
    待合同下单: '工费审核已通过，请在合同下单工作台完成下单。',
    待提交模具影像: '使用手机拍摄版种照片，视频可选，并提交给业务员确认。',
    待确认模具影像: '查看跟单提交的版种照片；如有视频一并查看，确认后由跟单提交产品影像。',
    待提交样品图: '使用手机拍摄样品照片，视频可选，并提交给业务员确认。',
    待确认样品: '查看样品影像，并选择后续处理结果。',
    待重新做判断: '确认样品是否重新制作或退货。',
    待确认暂停: '业务员已发起暂停生产，原流程推进已锁定，等待跟单联系供应商并上传确认截图。',
    已暂停: '生产单已暂停生产，原流程推进已锁定；业务员可发起启用生产或作废生产单。',
    待确认启用: '业务员已发起启用生产，等待跟单联系供应商并上传确认截图后恢复原生产环节。',
    待确认作废: '业务员已申请作废生产单，等待跟单联系供应商并上传确认截图后完成作废。',
    已完成: '生产流程已完成。',
    结单待审核: '生产单已提交结单申请，等待生产结单审核人处理。',
    已结单: '该生产单已按结单申请结束流程。',
    已作废: '此生产单已作废。',
  }
  return descriptions[status] ?? '查看当前生产流程并处理待办步骤。'
}
