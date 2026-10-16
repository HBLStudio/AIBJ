import type { ReactNode } from 'react'
import { formatMoneyNumber } from '../../shared/decimal'
import type { QuoteCalculation } from '../../shared/quote-calculation'

const money = (value: number) => formatMoneyNumber(value)

export function quoteCostTotalItems(calculation: QuoteCalculation | null) {
  return [
    ['工费合计', calculation?.totals?.工费合计 ?? 0],
    ['电镀费合计', calculation?.totals?.电镀费合计 ?? 0],
    ['石头成本合计', calculation?.totals?.石头成本合计 ?? 0],
    ['版费', calculation?.breakdown.版费 ?? 0],
  ] as const
}

export function QuoteCostTotals({ calculation, plateFeeSlot }: { calculation: QuoteCalculation | null; plateFeeSlot?: ReactNode }) {
  return (
    <div data-quote-cost-totals className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {quoteCostTotalItems(calculation).map(([label, amount]) => (
        label === '版费' && plateFeeSlot
          ? <div key={label} className="min-w-0">{plateFeeSlot}</div>
          : <div key={label} className="rounded-md border border-[#dce5e6] bg-[#fbfcfc] px-3 py-2 text-center text-[#2a3c45]">
              <strong className="block text-base tabular-nums">{money(amount)}</strong>
              <span className="text-xs text-[#607078]">{label}</span>
            </div>
      ))}
    </div>
  )
}
