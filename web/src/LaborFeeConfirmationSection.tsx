import type { ReactNode } from 'react'
import type { QuoteCalculation } from '../../shared/quote-calculation'
import { LaborFeeTotalTrigger } from './LaborFeeTotalTrigger'
import type { LaborDetail } from './laborTypes'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-sm font-medium text-text">{label}</span>{children}</label>
}

function ReadValue({ value }: { value: string | null | undefined }) {
  return <div className="flex min-h-10 items-center rounded-md border border-border bg-surface-muted px-3 text-sm text-ink">{value?.trim() ? value : '—'}</div>
}

function numericInputValue(value: string) {
  return value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
}

function EditValue({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <input
      type="number"
      min="0"
      step="any"
      inputMode="decimal"
      value={value}
      onChange={(event) => onChange(numericInputValue(event.target.value))}
      className="min-h-10 w-full rounded-md border border-border bg-white px-3 text-sm tabular-nums text-ink outline-none focus:border-brand-soft [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
    />
  )
}

export function LaborFeeConfirmationSection({
  detail,
  canEdit,
  draft,
  onDraftChange,
  calculation = null,
  showLaborFeeTotal = false,
}: {
  detail: LaborDetail
  canEdit: boolean
  draft?: Record<string, string>
  onDraftChange?: (key: string, value: string) => void
  calculation?: QuoteCalculation | null
  showLaborFeeTotal?: boolean
}) {
  const quotePriceDetails = detail.quoteInfo?.trim() ?? ''
  return (
    <section className="rounded-lg border border-border bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)]" aria-labelledby="labor-fee-confirmation-title">
      <div className="mb-3 flex items-center justify-between gap-3 border-b border-border-subtle pb-3">
        <h2 id="labor-fee-confirmation-title" className="text-sm font-semibold text-ink">工费管理</h2>
        {showLaborFeeTotal ? <LaborFeeTotalTrigger calculation={calculation} /> : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div>
          <h3 id="labor-quote-price-details-title" className="mb-1.5 text-sm font-medium text-text">报价明细</h3>
          <div
            role="region"
            aria-labelledby="labor-quote-price-details-title"
            className="min-h-10 whitespace-pre-wrap rounded-md border border-border bg-surface-muted px-3 py-2 text-sm leading-6 text-ink"
          >
            {quotePriceDetails || '—'}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="客户售价"><ReadValue value={detail.salesPrice} /></Field>
          <Field label="客户版费"><ReadValue value={detail.customerPlateFee} /></Field>
          <Field label="核定工费">{canEdit ? <EditValue value={draft?.最终价格 ?? detail.finalPrice ?? ''} onChange={(value) => onDraftChange?.('最终价格', value)} /> : <ReadValue value={detail.finalPrice} />}</Field>
          <Field label="供应商版费">{canEdit ? <EditValue value={draft?.最终版费 ?? detail.finalPlateFee ?? ''} onChange={(value) => onDraftChange?.('最终版费', value)} /> : <ReadValue value={detail.finalPlateFee} />}</Field>
          <Field label="样品费">{canEdit ? <EditValue value={draft?.样品费 ?? detail.sampleFee ?? ''} onChange={(value) => onDraftChange?.('样品费', value)} /> : <ReadValue value={detail.sampleFee} />}</Field>
        </div>
      </div>
    </section>
  )
}
