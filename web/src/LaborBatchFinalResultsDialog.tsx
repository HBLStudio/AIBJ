import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import {
  canConfirmLaborBatchFinalResults,
  toggleLaborBatchDelta,
  type LaborBatchDeltaOperation,
  type LaborBatchFinalResultsValues,
} from './laborBatchFinalResults'
import { UiButton } from './UiButton'

export type { LaborBatchFinalResultsValues }

function numericInputValue(value: string) {
  return value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
}

function deltaButtonClass(active: boolean) {
  return active
    ? 'grid size-10 shrink-0 place-items-center rounded-md border border-[#087f68] bg-[#087f68] text-lg font-semibold leading-none text-white'
    : 'grid size-10 shrink-0 place-items-center rounded-md border border-[#dce5e6] bg-white text-lg font-semibold leading-none text-[#40525b] hover:bg-[#f3f6f5]'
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
  return (
    <div>
      <span className="mb-1.5 block text-sm font-medium text-[#40525b]">{label}</span>
      <div className="flex items-center gap-1.5">
        <input
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          aria-label={label}
          placeholder="留空则不修改"
          value={value}
          onChange={(event) => onChange(numericInputValue(event.target.value))}
          className="min-h-10 min-w-0 flex-1 rounded-md border border-[#dce5e6] bg-white px-3 text-sm tabular-nums text-[#2a3c45] outline-none focus:border-[#6fb9aa] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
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
  const [priceOperation, setPriceOperation] = useState<LaborBatchDeltaOperation | null>(null)
  const [plateOperation, setPlateOperation] = useState<LaborBatchDeltaOperation | null>(null)
  const values: LaborBatchFinalResultsValues = {
    ...(finalPrice.trim() ? { finalPrice: finalPrice.trim() } : {}),
    ...(finalPlateFee.trim() ? { finalPlateFee: finalPlateFee.trim() } : {}),
    ...(priceOperation ? { finalPriceOperation: priceOperation } : {}),
    ...(plateOperation ? { finalPlateFeeOperation: plateOperation } : {}),
  }
  const confirmDisabled = !canConfirmLaborBatchFinalResults(values)
  const hasDelta = Boolean(priceOperation || plateOperation)
  useEffect(() => {
    cancelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onCancel() }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onCancel])
  return createPortal(
    <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel() }}>
      <section role="dialog" aria-modal="true" aria-labelledby="labor-batch-final-results-title" className="ui-dialog w-full max-w-md overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl shadow-[#17352b]/20">
        <header className="flex items-center justify-between border-b border-[#edf1f2] px-5 py-4">
          <h2 id="labor-batch-final-results-title" className="text-base font-semibold text-[#2a3c45]">批量修改</h2>
          <button type="button" aria-label="关闭批量修改" title="关闭" onClick={onCancel} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={17} /></button>
        </header>
        <div className="space-y-3 px-5 py-5 text-sm leading-6 text-[#52645c]">
          <p>将修改已选的 {count} 条记录。未填写的字段保持原值。右侧 +/- 只选择增加或减少（可先点再填，或先填再点），点「确认修改」后才提交。不选 +/- 时，已填字段写成同一数值。增减时空值按 0，结果不能小于 0。仅 {statusHint} 状态可以修改。</p>
          <AmountField
            label="最终价格"
            value={finalPrice}
            operation={priceOperation}
            onChange={setFinalPrice}
            onOperation={setPriceOperation}
          />
          <AmountField
            label="最终版费"
            value={finalPlateFee}
            operation={plateOperation}
            onChange={setFinalPlateFee}
            onOperation={setPlateOperation}
          />
          {hasDelta ? <p>已选择增加或减少，点「确认修改」后才会提交。</p> : null}
        </div>
        <footer className="flex justify-end gap-2 border-t border-[#edf1f2] bg-[#fbfcfc] px-5 py-3">
          <button ref={cancelRef} type="button" onClick={onCancel} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-medium text-[#52645c] hover:bg-[#f4f7f6]">取消</button>
          <UiButton
            type="button"
            disabled={confirmDisabled}
            onClick={() => onConfirm(values)}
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
