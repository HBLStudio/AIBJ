import { productionWorkflowSummaryState } from './productionWorkflowSummaryModel'
import { productionStepDescription } from '../../shared/production-workflow-steps'
import type { ProductionDetail } from './productionWorkspaceTypes'
import { productionNeedsLaborConfirmation } from '../../shared/production-labor-choice'
import { productionPayloadBoolean } from '../../shared/production-payload-values'

export function ProductionWorkflowSummary({ detail }: { detail: ProductionDetail }) {
  const payload = detail.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) ? detail.payload as Record<string, unknown> : {}
  const options = { skipLaborConfirmation: !productionNeedsLaborConfirmation(payload), needsProductImages: productionPayloadBoolean(payload, 'needsProductImages') !== false, remakeResult: detail.remakeResult }
  const summary = productionWorkflowSummaryState(detail.status, options)
  const waitingTitle = summary.role ? `等待${summary.role}处理` : summary.message
  const nextStep = productionStepDescription(detail.status, detail.orderType, options)
  const extraMessage = summary.message === '等待处理。' || (options.skipLaborConfirmation && detail.status === '待合同下单') ? '' : ' ' + summary.message

  return (
    <section aria-label="生产流程摘要" className="flex min-h-[300px] flex-col items-center justify-center px-4 py-9 text-center">
      <div aria-hidden="true" className="relative mb-5 grid size-40 place-items-center">
        <span className="absolute inset-2 rounded-full bg-brand-surface" />
        <span className="absolute left-1 top-10 size-2 rounded-full bg-brand/30" />
        <span className="absolute right-2 top-7 size-3 rounded-full bg-[#f1d8a5]" />
        <span className="absolute bottom-4 left-7 size-1.5 rounded-full bg-[#b8d8ce]" />
        <svg viewBox="0 0 160 128" className="relative w-36 drop-shadow-sm" fill="none">
          <path d="M25 89.5c11-6.3 27-9.5 55-9.5s44 3.2 55 9.5v8c-11 6.4-27 9.5-55 9.5s-44-3.1-55-9.5v-8Z" fill="#dcece7" />
          <path d="M47 30.5c0-4.1 3.4-7.5 7.5-7.5h46c4.1 0 7.5 3.4 7.5 7.5v53H47v-53Z" fill="white" stroke="#c9ddd7" strokeWidth="2" />
          <path d="M59 42h37M59 53h29M59 64h34" stroke="#c7d8d4" strokeWidth="4" strokeLinecap="round" />
          <path d="m40 78 19-9h42l19 9-12 18H52L40 78Z" fill="#dcece7" stroke="#b8d8ce" strokeWidth="2" strokeLinejoin="round" />
          <path d="M50 78h60l-8 11H58l-8-11Z" fill="#eef6f3" />
          <path d="M104 23h22a8 8 0 0 1 8 8v11a8 8 0 0 1-8 8h-6l-7 7v-7h-9a8 8 0 0 1-8-8V31a8 8 0 0 1 8-8Z" fill="white" stroke="#d8e5e2" strokeWidth="2" />
          <circle cx="108" cy="36" r="2" fill="#8aaba2" />
          <circle cx="117" cy="36" r="2" fill="#8aaba2" />
          <circle cx="126" cy="36" r="2" fill="#8aaba2" />
          <circle cx="42" cy="43" r="9" fill="#e9f3ef" />
          <path d="M42 38v5l3 2" stroke="#4f8d7d" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <h3 className="text-lg font-semibold tracking-tight text-ink sm:text-xl">{waitingTitle}</h3>
      <p className="mt-2 max-w-md text-sm leading-6 text-muted">
        {summary.role ? nextStep + extraMessage : '该生产单当前没有待处理步骤。'}
      </p>
    </section>
  )
}
