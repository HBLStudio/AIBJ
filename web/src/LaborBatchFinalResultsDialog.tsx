import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { LABOR_BATCH_FINAL_RESULTS_MAX } from '../../shared/labor-actions'
import {
  canConfirmLaborBatchFinalResults,
  laborBatchAmountError,
  toggleLaborBatchDelta,
  type LaborBatchDeltaOperation,
  type LaborBatchFinalResultsValues,
} from './laborBatchFinalResults'
import { SupplierPicker, type SupplierChoice } from './SupplierPicker'
import { UiButton } from './UiButton'
import { DecimalInput } from './DecimalInput'

export type { LaborBatchFinalResultsValues }

function deltaButtonClass(active: boolean) {
  return active
    ? 'grid size-10 shrink-0 place-items-center rounded-md border border-brand bg-brand text-lg font-semibold leading-none text-white'
    : 'grid size-10 shrink-0 place-items-center rounded-md border border-border bg-white text-lg font-semibold leading-none text-text hover:bg-surface-muted'
}

function AmountField({
  label,
  value,
  operation,
  onChange,
  onOperation,
}: {
  label: string
  value: string
  operation: LaborBatchDeltaOperation | null
  onChange: (value: string) => void
  onOperation: (operation: LaborBatchDeltaOperation | null) => void
}) {
  const error = laborBatchAmountError(value, operation)
  return (
    <div>
      <span className="mb-1.5 block text-sm font-medium text-text">{label}</span>
      <div className="flex items-center gap-1.5">
        <DecimalInput
          label={label}
          placeholder="留空则不修改"
          value={value}
          invalid={Boolean(error)}
          onChange={onChange}
          className="min-h-10 min-w-0 flex-1 rounded-md border border-border bg-white px-3 text-sm tabular-nums text-ink outline-none focus:border-brand-soft"
        />
        <button
          type="button"
          aria-label={`${label}增加`}
          aria-pressed={operation === 'add'}
          title="选择后，确认修改时每条在原值上增加该金额"
          onClick={() => onOperation(toggleLaborBatchDelta(operation, 'add'))}
          className={deltaButtonClass(operation === 'add')}
        >
          +
        </button>
        <button
          type="button"
          aria-label={`${label}减少`}
          aria-pressed={operation === 'sub'}
          title="选择后，确认修改时每条在原值上减少该金额"
          onClick={() => onOperation(toggleLaborBatchDelta(operation, 'sub'))}
          className={deltaButtonClass(operation === 'sub')}
        >
          -
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-danger">{label}：{error}</p>}
    </div>
  )
}

export function LaborBatchFinalResultsDialog({
  count,
  statusHint,
  onConfirm,
  onCancel,
}: {
  count: number
  statusHint: string
  onConfirm: (values: LaborBatchFinalResultsValues) => void
  onCancel: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  const [finalPrice, setFinalPrice] = useState('')
  const [finalPlateFee, setFinalPlateFee] = useState('')
  const [sampleFee, setSampleFee] = useState('')
  const [priceOperation, setPriceOperation] = useState<LaborBatchDeltaOperation | null>(null)
  const [plateOperation, setPlateOperation] = useState<LaborBatchDeltaOperation | null>(null)
  const [sampleOperation, setSampleOperation] = useState<LaborBatchDeltaOperation | null>(null)
  const [suppliers, setSuppliers] = useState<SupplierChoice[]>([])
  const [supplier, setSupplier] = useState('')
  const [supplierSelected, setSupplierSelected] = useState(false)
  const [supplierTouched, setSupplierTouched] = useState(false)
  const [supplierLoading, setSupplierLoading] = useState(true)
  const [supplierLoadError, setSupplierLoadError] = useState('')
  const [supplierLoadAttempt, setSupplierLoadAttempt] = useState(0)
  const [formError, setFormError] = useState('')
  useEffect(() => {
    let active = true
    setSupplierLoading(true)
    setSupplierLoadError('')
    void requestJson<{ suppliers?: SupplierChoice[] }>('/api/labor-fee-confirmations/batch/suppliers')
      .then((response) => {
        if (!active) return
        setSuppliers((response.suppliers ?? []).filter((item) => typeof item?.name === 'string' && item.name.trim()))
      })
      .catch((cause) => {
        if (!active) return
        setSupplierLoadError(readableApiError(cause, '有效供应商列表加载失败，请稍后重试。'))
        setSuppliers([])
      })
      .finally(() => { if (active) setSupplierLoading(false) })
    return () => { active = false }
  }, [supplierLoadAttempt])
  const hasSelectedSupplier = supplierSelected && suppliers.some((item) => item.name === supplier)
  const values: LaborBatchFinalResultsValues = {
    ...(hasSelectedSupplier && supplier.trim() ? { supplier: supplier.trim() } : {}),
    ...(finalPrice.trim() ? { finalPrice: finalPrice.trim() } : {}),
    ...(finalPlateFee.trim() ? { finalPlateFee: finalPlateFee.trim() } : {}),
    ...(sampleFee.trim() ? { sampleFee: sampleFee.trim() } : {}),
    ...(priceOperation ? { finalPriceOperation: priceOperation } : {}),
    ...(plateOperation ? { finalPlateFeeOperation: plateOperation } : {}),
    ...(sampleOperation ? { sampleFeeOperation: sampleOperation } : {}),
  }
  const invalidSupplierSelection = supplierTouched && !hasSelectedSupplier
  const tooMany = count > LABOR_BATCH_FINAL_RESULTS_MAX
  const confirmDisabled = !count || tooMany || !canConfirmLaborBatchFinalResults(values) || invalidSupplierSelection
  const hasDelta = Boolean(priceOperation || plateOperation || sampleOperation)
  useEffect(() => {
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onCancel() }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onCancel])
  return createPortal(
    <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="labor-batch-final-results-title" className="ui-dialog flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-xl border border-border bg-white shadow-2xl shadow-brand-ink/20">
        <header className="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
          <h2 id="labor-batch-final-results-title" className="text-base font-semibold text-ink">批量改终价/版费</h2>
          <button type="button" aria-label="关闭批量改终价/版费" title="关闭" onClick={onCancel} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted"><X size={17} /></button>
        </header>
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-5 py-5 text-sm leading-6 text-text">
          {tooMany && <p role="alert" className="text-danger">一次最多修改 {LABOR_BATCH_FINAL_RESULTS_MAX} 条工费记录，请重新勾选。</p>}
          <p>将修改已选的 {count} 条记录。未填写的字段保持原值。右侧 +/- 只选择增加或减少（可先点再填，或先填再点），点「确认修改」后才提交。不选 +/- 时，已填字段写成同一数值。增减时空值按 0，结果不能小于 0。仅 {statusHint} 状态可以修改。</p>
          <div>
            <span className="mb-1.5 block text-sm font-medium text-text">供应商</span>
            <SupplierPicker
              options={suppliers}
              value={supplier}
              onChange={(value) => {
                setSupplierTouched(true)
                setSupplier(value)
                setSupplierSelected(Boolean(value.trim() && suppliers.some((item) => item.name === value)))
                setFormError('')
              }}
              disabled={supplierLoading || !suppliers.length}
            />
            {supplierLoading && <p className="mt-1.5 text-xs text-muted">正在加载有效供应商…</p>}
            {!supplierLoading && supplierLoadError && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-danger">
                <span>{supplierLoadError}</span>
                <button type="button" className="font-medium underline underline-offset-2" onClick={() => setSupplierLoadAttempt((value) => value + 1)}>重试</button>
              </div>
            )}
            {!supplierLoading && !supplierLoadError && !suppliers.length && <p className="mt-1.5 text-xs text-danger">当前没有可选的有效供应商，供应商修改暂不可用。</p>}
            {invalidSupplierSelection && <p className="mt-1.5 text-xs text-danger">请选择有效的供应商。</p>}
          </div>
          <AmountField
            label="核定工费"
            value={finalPrice}
            operation={priceOperation}
            onChange={setFinalPrice}
            onOperation={setPriceOperation}
          />
          <AmountField
            label="供应商版费"
            value={finalPlateFee}
            operation={plateOperation}
            onChange={setFinalPlateFee}
            onOperation={setPlateOperation}
          />
          <AmountField
            label="样品费"
            value={sampleFee}
            operation={sampleOperation}
            onChange={setSampleFee}
            onOperation={setSampleOperation}
          />
          {hasDelta ? <p>已选择增加或减少，点「确认修改」后才会提交。</p> : null}
          {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-border-subtle bg-surface-muted px-5 py-3">
          <button ref={cancelRef} type="button" onClick={onCancel} className="h-9 rounded-md border border-border bg-white px-4 text-sm font-medium text-text hover:bg-surface-muted">取消</button>
          <UiButton
            type="button"
            disabled={confirmDisabled}
            onClick={() => {
              if (invalidSupplierSelection) {
                setFormError('请选择有效的供应商。')
                return
              }
              onConfirm(values)
            }}
            className="px-4"
           variant="primary" size="md">
            确认修改
          </UiButton>
        </footer>
      </section>
    </div>,
    document.body,
  )
}
