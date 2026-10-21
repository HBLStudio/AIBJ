import type { ReactNode } from 'react'
import type { QuoteCalculation } from '../../shared/quote-calculation'
import { LaborFeeTotalTrigger } from './LaborFeeTotalTrigger'
import type { LaborDetail } from './laborTypes'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-sm font-medium text-[#40525b]">{label}</span>{children}</label>
}

function ReadValue({ value }: { value: string | null | undefined }) {
  return <div className="flex min-h-10 items-center rounded-md border border-[#dce5e6] bg-[#f8fafb] px-3 text-sm text-[#2a3c45]">{value?.trim() ? value : '—'}</div>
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
      className="min-h-10 w-full rounded-md border border-[#dce5e6] bg-white px-3 text-sm tabular-nums text-[#2a3c45] outline-none focus:border-[#6fb9aa] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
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
    <section className="rounded-lg border border-[#dce5e6] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)]" aria-labelledby="labor-fee-confirmation-title">
      <div className="mb-3 flex items-center justify-between gap-3 border-b border-[#edf1f2] pb-3">
        <h2 id="labor-fee-confirmation-title" className="text-sm font-semibold text-[#2a3c45]">工费审核</h2>
        {showLaborFeeTotal ? <LaborFeeTotalTrigger calculation={calculation} /> : null}
      </div>
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div>
          <h3 id="labor-quote-price-details-title" className="mb-1.5 text-sm font-medium text-[#40525b]">报价格明细</h3>
          <div
            role="region"
            aria-labelledby="labor-quote-price-details-title"
            className="min-h-10 whitespace-pre-wrap rounded-md border border-[#dce5e6] bg-[#f8fafb] px-3 py-2 text-sm leading-6 text-[#2a3c45]"
          >
            {quotePriceDetails || '—'}
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="销售价格"><ReadValue value={detail.salesPrice} /></Field>
          <Field label="业务报给客户的版费"><ReadValue value={detail.customerPlateFee} /></Field>
          <Field label="最终价格">{canEdit ? <EditValue value={draft?.最终价格 ?? detail.finalPrice ?? ''} onChange={(value) => onDraftChange?.('最终价格', value)} /> : <ReadValue value={detail.finalPrice} />}</Field>
          <Field label="最终版费">{canEdit ? <EditValue value={draft?.最终版费 ?? detail.finalPlateFee ?? ''} onChange={(value) => onDraftChange?.('最终版费', value)} /> : <ReadValue value={detail.finalPlateFee} />}</Field>
        </div>
      </div>
    </section>
  )
}
