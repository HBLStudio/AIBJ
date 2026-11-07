import { useEffect, useMemo, useRef, useState } from 'react'
import { formatMoneyNumber } from '../../shared/decimal'
import { getKGoldPlainChainFineness, isKGoldPlainChainCatalogQuote, parseKGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain'
import { calculateCastingWeight, formatCalculationNumber, getGoldValueRule, isGoldMaterial, isQuoteCostItemVisible, isSilverMaterial, supportsSemiFinishedWeight, type QuoteCalculation } from '../../shared/quote-calculation'
import { hasCastingWeight } from '../../shared/casting-rules'
import { isPearlLengthUnit, normalizePearlUnit } from '../../shared/pearl-pricing'
import { CASTING_FEE_GROUP, displayQuoteUnitLabel, groupLabel, type DetailRow } from './quote-detail-model'
import { groupOverviewTotal } from './quote-detail-calculations'
import { QuoteCostTotals } from './QuoteCostTotals'
import { displayAuxiliaryInfo } from './quote-detail-reference'
import { popupMenuPosition, type PopupMenuPosition } from './popupMenuPosition'

const PREVIEW_HIDE_DELAY_MS = 200
const PREVIEW_WIDTH = 320
const PREVIEW_MAX_HEIGHT = 320

type FormulaItem = { key: keyof QuoteCalculation['breakdown']; label: string; groups?: string[]; includedInCost?: boolean }

const CATALOG_ITEMS: FormulaItem[] = [
  { key: '金值', label: '金值' },
  { key: '基础工费', label: '基础工费', groups: ['基础工费'] },
  { key: '补口费', label: '补口费', groups: ['补口费'] },
  { key: '其他费', label: '其他费', groups: ['其他费'] },
]

const ITEMS: FormulaItem[] = [
  { key: '银值', label: '银值' },
  { key: '金值', label: '金值' },
  { key: '倒模费', label: '倒模费', groups: [CASTING_FEE_GROUP] },
  { key: '执抛费', label: '执抛费', groups: ['执抛费'] },
  { key: '链条电镀费', label: '链条电镀费', groups: ['链条电镀费'] },
  { key: '倒模电镀费', label: '倒模电镀费', groups: ['倒模电镀费'] },
  { key: '镶工费', label: '镶工费', groups: ['镶工费'] },
  { key: '石头成本', label: '石头成本', groups: ['石头明细'] },
  { key: '焊接费', label: '焊接费', groups: ['焊接费'] },
  { key: '其他费', label: '其他费', groups: ['其他费'] },
  { key: '胚底费', label: '胚底费', groups: ['胚底费'] },
  { key: '链条', label: '链条', groups: ['链条明细'] },
  { key: '配件', label: '配件', groups: ['配件明细'] },
  { key: '珍珠费', label: '珍珠费', groups: ['珍珠费'] },
  { key: '半成品工费', label: '半成品工费', groups: ['链条明细', '配件明细'] },
  { key: '石位链工费', label: '石位链工费', groups: ['石位链工费'] },
  { key: '利润', label: '利润', groups: ['利润'] },
  { key: '版费', label: '版费', groups: ['版费'] },
]

const money = (value: number) => formatMoneyNumber(value)

const inputNumber = (value: unknown) => formatCalculationNumber(Number(String(value ?? '').replace(/,/g, '').trim()) || 0)

type HoverState = { key: string; position: PopupMenuPosition }

function previewPosition(element: HTMLElement) {
  const rect = element.getBoundingClientRect()
  return popupMenuPosition(
    { left: rect.left + rect.width / 2 - PREVIEW_WIDTH / 2, top: rect.top, bottom: rect.bottom },
    { width: window.innerWidth, height: window.innerHeight },
    { menuWidth: PREVIEW_WIDTH, preferredHeight: PREVIEW_MAX_HEIGHT, gap: 8, margin: 12 },
  )
}

function previewLines(row: DetailRow, material: string) {
  const pearl = row.groupKey === '珍珠费'
  const pearlLength = pearl && isPearlLengthUnit(row.fieldValues?.unit)
  const values = [
    ...displayAuxiliaryInfo(row, material).split('\n'),
    row.fieldValues?.unit ? `单位：${displayQuoteUnitLabel(pearl ? normalizePearlUnit(row.fieldValues.unit) : row.fieldValues.unit)}` : '',
    (!pearl || pearlLength) && row.fieldValues?.length ? `长度：${row.fieldValues.length}` : '',
    row.groupKey === '版费' || pearlLength ? '' : row.fieldValues?.quantity || row.quantity ? `数量：${row.fieldValues?.quantity || row.quantity}` : '',
    row.groupKey === '版费' ? '' : row.fieldValues?.unitPrice || row.unitPrice ? `单价：${row.fieldValues?.unitPrice || row.unitPrice}` : '',
    isGoldMaterial(material) && (row.groupKey === '链条明细' || row.groupKey === '配件明细')
      ? ''
      : row.groupKey === '版费'
        ? (row.fieldValues?.subtotal || row.subtotal || row.fieldValues?.unitPrice || row.unitPrice ? `小计：${row.fieldValues?.subtotal || row.subtotal || row.fieldValues?.unitPrice || row.unitPrice}` : '')
        : row.fieldValues?.subtotal || row.subtotal ? `小计：${row.fieldValues?.subtotal || row.subtotal}` : '',
    row.note ? `明细费用备注：${row.note}` : '',
  ]
  return values.filter(Boolean)
}

function catalogFormula(key: keyof QuoteCalculation['breakdown'], calculation: QuoteCalculation | null, material: string) {
  if (!calculation) return null
  const snapshot = parseKGoldPlainChainSnapshot(calculation.inputs.fields.上架款K金素链)
  const rule = getGoldValueRule(material)
  if (!snapshot || !rule) return null
  const fineness = getKGoldPlainChainFineness(material) ?? rule.fineness
  const estimatedWeight = inputNumber(snapshot.预估金重)
  if (key === '金值') {
    return {
      expression: `倒模重量 ${formatCalculationNumber(calculateCastingWeight(calculation.inputs.fields))}g × 足金金价 ${inputNumber(calculation.inputs.fields.足金金价)} 元/g × 损耗 ${snapshot.损耗} × 折足系数 ${fineness}`,
      result: `${money(calculation.breakdown.金值)} 元`,
    }
  }
  if (key === '基础工费') {
    return {
      expression: `（确认工费 ${inputNumber(snapshot.确认工费)} + 电镀费 ${inputNumber(snapshot.电镀费)}） × （预估金重 ${estimatedWeight}g + 0.1） + 1`,
      result: `${money(calculation.breakdown.基础工费 ?? 0)} 元`,
    }
  }
  if (key === '补口费') {
    return {
      expression: `（1 - 折足系数 ${fineness}） × （预估金重 ${estimatedWeight}g + 0.1） × 损耗 ${snapshot.损耗} × 补口费/克 ${inputNumber(snapshot.补口费每克)}`,
      result: `${money(calculation.breakdown.补口费 ?? 0)} 元`,
    }
  }
  return null
}

function metalFormula(key: keyof QuoteCalculation['breakdown'], calculation: QuoteCalculation | null, material: string) {
  if (!calculation) return null
  if (isKGoldPlainChainCatalogQuote(calculation.inputs.fields)) return catalogFormula(key, calculation, material)
  if (!['银值', '金值'].includes(key)) return null
  const fields = calculation.inputs.fields
  const style = String(fields.款式 ?? '')
  const semiFinishedWeight = inputNumber(fields.半成品重量)
  const castingWeight = formatCalculationNumber(calculateCastingWeight(fields))
  const includesCastingWeight = hasCastingWeight(material, style)
  const includesSemiFinishedWeight = supportsSemiFinishedWeight(material, style)
  const weightExpression = includesSemiFinishedWeight && includesCastingWeight
    ? `半成品重量 ${semiFinishedWeight}g + 倒模重量 ${castingWeight}g`
    : includesSemiFinishedWeight
      ? `半成品重量 ${semiFinishedWeight}g`
      : `倒模重量 ${castingWeight}g`
  if (key === '银值') {
    return {
      expression: `（${weightExpression}） × 银价 ${inputNumber(fields.银价)} 元/g`,
      result: `${money(calculation.breakdown.银值)} 元`,
    }
  }
  const rule = getGoldValueRule(material)
  if (!rule) return null
  return {
    expression: `（${weightExpression}） × 足金金价 ${inputNumber(fields.足金金价)} 元/g × 折足系数 ${rule.fineness} × 损耗 ${rule.loss}`,
    result: `${money(calculation.breakdown.金值)} 元`,
  }
}

export function QuoterCostFormula({
  calculation,
  rows,
  material,
  editableGroups,
  requiredCostItems,
  embedded = false,
  onEditGroup,
}: {
  calculation: QuoteCalculation | null
  rows: DetailRow[]
  material: string
  editableGroups: readonly string[]
  requiredCostItems: readonly string[]
  embedded?: boolean
  onEditGroup?: (group: string, trigger: HTMLElement) => void
}) {
  const values = calculation?.breakdown
  const catalogQuote = isKGoldPlainChainCatalogQuote(calculation?.inputs.fields)
  const [hover, setHover] = useState<HoverState | null>(null)
  const hideTimerRef = useRef<number | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)
  const previewTriggerRef = useRef<HTMLElement | null>(null)
  const previewItems = catalogQuote ? CATALOG_ITEMS : ITEMS
  const itemPreviews = useMemo(() => new Map(previewItems.map((item) => [item.key, item.groups ? rows.filter((row) => item.groups!.includes(row.groupKey)) : []])), [previewItems, rows])
  const requiredCostItemSet = useMemo(() => new Set(requiredCostItems), [requiredCostItems])
  const visibleItems = useMemo(() => {
    if (catalogQuote) return CATALOG_ITEMS
    return ITEMS.filter((item) => {
      if (!isQuoteCostItemVisible(material, item.key)) return false
      if (item.key === '银值') return isSilverMaterial(material)
      if (item.key === '金值') return isGoldMaterial(material)
      if (item.key !== '倒模费' && item.key !== '珍珠费' && !requiredCostItemSet.has(item.key)) return false
      return Boolean(item.groups?.some((group) => editableGroups.includes(group)))
    })
  }, [catalogQuote, editableGroups, material, requiredCostItemSet])
  const costItems = visibleItems.filter((item) => item.key !== '版费')
  const plateFeeItem = visibleItems.find((item) => item.key === '版费')
  const interactive = Boolean(onEditGroup)

  const cancelHidePreview = () => {
    if (hideTimerRef.current == null) return
    window.clearTimeout(hideTimerRef.current)
    hideTimerRef.current = null
  }

  const scheduleHidePreview = () => {
    cancelHidePreview()
    hideTimerRef.current = window.setTimeout(() => {
      hideTimerRef.current = null
      setHover(null)
    }, PREVIEW_HIDE_DELAY_MS)
  }

  useEffect(() => () => {
    if (hideTimerRef.current != null) window.clearTimeout(hideTimerRef.current)
  }, [])

  useEffect(() => {
    if (!hover) return
    let frame = 0
    const onScroll = (event: Event) => {
      const target = event.target
      if (target instanceof Node && tooltipRef.current?.contains(target)) return
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const trigger = previewTriggerRef.current
        if (!trigger?.matches(':hover, :focus-visible')) {
          setHover(null)
          return
        }
        const position = previewPosition(trigger)
        setHover((current) => current ? { ...current, position } : current)
      })
    }
    const onResize = () => setHover(null)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [hover])

  const showPreview = (key: string, element: HTMLElement) => {
    cancelHidePreview()
    previewTriggerRef.current = element
    setHover({ key, position: previewPosition(element) })
  }

  const renderItem = (item: (typeof ITEMS)[number], index: number, showPlus: boolean, fill = false) => {
    const viewable = Boolean(item.groups?.some((group) => editableGroups.includes(group)))
    const amount = values?.[item.key] ?? 0
    const hasAmount = money(amount) !== '0.00'
    const chipClass = `formula-chip-in group relative rounded-md border px-3 py-2 text-center ${fill ? 'w-full' : ''} ${hasAmount ? 'border-[#dce5e6] bg-white text-[#2a3c45]' : 'border-[#f4c8be] bg-danger-surface text-danger'} ${interactive && viewable ? 'cursor-pointer hover:border-[#9aa8ad] hover:bg-[#f4f7f6] focus:outline-none focus:ring-2 focus:ring-[#dce5e6]' : 'cursor-default'}`
    const describedBy = hover?.key === item.key ? `formula-preview-${item.key}` : undefined
    const chipBody = <><strong className="block text-base tabular-nums">{money(amount)}</strong><span className={`text-xs ${hasAmount ? 'text-[#607078]' : 'text-[#b42318]'}`}>{item.label}</span></>
    return <span key={item.key} className={fill ? 'block min-w-0 w-full' : 'inline-flex shrink-0 items-center gap-2 whitespace-nowrap'}>
      {showPlus && index > 0 && <span className="text-lg font-semibold">+</span>}
      {interactive
        ? <button
            type="button"
            data-quote-cost-item={item.label}
            aria-describedby={describedBy}
            aria-disabled={!viewable}
            disabled={!viewable}
            onMouseEnter={(event) => showPreview(item.key, event.currentTarget)}
            onFocus={(event) => showPreview(item.key, event.currentTarget)}
            onMouseLeave={scheduleHidePreview}
            onBlur={scheduleHidePreview}
            onClick={(event) => {
              setHover(null)
              const group = item.key === '半成品工费'
                ? '半成品工费'
                : item.groups?.find((candidate) => editableGroups.includes(candidate))
              if (group) onEditGroup?.(group, event.currentTarget)
            }}
            className={chipClass}
          >
            {chipBody}
          </button>
        : <div
            data-quote-cost-item={item.label}
            aria-describedby={describedBy}
            onMouseEnter={(event) => showPreview(item.key, event.currentTarget)}
            onMouseLeave={scheduleHidePreview}
            className={chipClass}
          >
            {chipBody}
          </div>}
    </span>
  }

  const formulaBar = (
    <div data-quote-cost-formula className="flex flex-wrap items-center gap-x-2 gap-y-2 rounded-md border border-[#f2aaa0] bg-[#fff9f8] p-4 text-[#607078]">
      <span data-formula-cluster="start" className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap">
        <div className={`rounded-md border px-4 py-2 text-center ${money(calculation?.result ?? 0) === '0.00' ? 'border-[#f2aaa0] bg-[#fff9f8] text-[#b42318]' : 'border-[#9ed8c5] bg-[#f3fcf7] text-[#087f68]'}`}><strong className="block text-base tabular-nums">{money(calculation?.result ?? 0)}</strong><span className="text-xs">采购成本</span></div>
        <span className="text-lg font-semibold">=</span>
        <span className="text-lg">(</span>
      </span>
      {costItems.map((item, index) => renderItem(item, index, true))}
      <span data-formula-cluster="end" className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap">
        <span className="text-lg">)</span>
        <span className="text-lg font-semibold">×</span>
        <span className="rounded-md border border-[#dce5e6] bg-white px-3 py-2 text-center"><strong className="block text-base tabular-nums text-[#2a3c45]">{calculation?.multiplier.toFixed(2) ?? '1.00'}</strong><span className="text-xs text-[#607078]">采购系数</span></span>
      </span>
    </div>
  )
  const hoverTooltip = hover && (() => {
    const item = visibleItems.find((candidate) => candidate.key === hover.key)
    if (!item) return null
    const itemRows = itemPreviews.get(item.key) ?? []
    const formula = itemRows.length ? null : metalFormula(item.key, calculation, material)
    return <div ref={tooltipRef} id={`formula-preview-${item.key}`} role="tooltip" data-formula-preview onMouseEnter={cancelHidePreview} onMouseLeave={scheduleHidePreview} className="fixed z-[70] flex w-[320px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-md border border-[#dce5e6] bg-white p-3 text-left text-xs text-[#40525b] shadow-xl" style={{ left: hover.position.left, top: hover.position.top, bottom: hover.position.bottom, maxHeight: hover.position.maxHeight }}>
      <strong className="block shrink-0 text-sm text-[#2a3c45]">{item.label}明细</strong>
      {formula ? <div className="mt-2 min-h-0 overflow-y-auto rounded border border-[#edf1f2] bg-[#fbfcfc] p-2 leading-5"><div className="font-medium text-[#607078]">计算公式</div><div>{formula.expression}</div><div className="mt-1 font-semibold text-[#2a3c45]">= {formula.result}</div></div> : !itemRows.length ? <p className="mt-2 text-[#8a979d]">{item.groups ? '暂无已选明细' : '此项由报价计价输入自动计算'}</p> : <div data-formula-preview-list className="mt-2 max-h-64 min-h-0 space-y-2 overflow-y-auto overscroll-contain">
        {itemRows.map((row, rowIndex) => <div key={row.id} className="rounded border border-[#edf1f2] bg-[#fbfcfc] p-2"><div className="mb-1 font-medium text-[#607078]">#{rowIndex + 1} {groupLabel(row.groupKey)}{groupOverviewTotal([row], row.groupKey, material) ? ` · ${groupOverviewTotal([row], row.groupKey, material)} 元` : ''}</div>{previewLines(row, material).map((line) => <div key={line} className="leading-5">{line}</div>)}</div>)}
      </div>}
    </div>
  })()
  const emptyNote = !calculation ? <p className="mt-2 text-xs text-[#8a979d]">暂无成本计算结果。</p> : null

  if (embedded) {
    return <>
      {formulaBar}
      <QuoteCostTotals calculation={calculation} plateFeeSlot={plateFeeItem ? renderItem(plateFeeItem, 0, false, true) : undefined} />
      {hoverTooltip}
      {emptyNote}
    </>
  }

  return (
    <section className="rounded-lg border border-[#dce5e6] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.035)]" aria-labelledby="quoter-cost-formula-title">
      <div className="mb-3 flex items-center justify-between gap-3 border-b border-[#edf1f2] pb-3">
        <h3 id="quoter-cost-formula-title" className="text-sm font-semibold text-[#2a3c45]">报价明细</h3>
      </div>
      <div className="pb-1">
        {formulaBar}
        <div className="mt-3 border-t border-[#edf1f2] pt-3">
          <QuoteCostTotals calculation={calculation} plateFeeSlot={plateFeeItem ? renderItem(plateFeeItem, 0, false, true) : undefined} />
        </div>
      </div>
      {hoverTooltip}
      {emptyNote}
    </section>
  )
}
