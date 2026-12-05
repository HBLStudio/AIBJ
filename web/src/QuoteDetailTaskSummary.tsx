import { PersonBadge } from './PersonBadge'
import { StatusBadge } from './StatusBadge'
import type { QuoteRow } from './quoteTypes'
import { displayQuoteStatus } from '../../shared/workspace-status-labels'

function handlerForQuote(quote: QuoteRow) {
  const person = quote.status === '业务确认' || quote.status === '退回业务'
    ? quote.salesperson
      ? { name: quote.salesperson, unionId: quote.salespersonUnionId, avatarUrl: quote.salespersonAvatarUrl }
      : null
    : quote.status === '报价审核' || quote.status === '退回报价'
      ? quote.quoter
        ? { name: quote.quoter, unionId: quote.quoterUnionId, avatarUrl: quote.quoterAvatarUrl }
        : null
      : null
  return person
}

function nextActionForStatus(status: string) {
  if (status === '业务确认' || status === '退回业务') return '业务员确认产品与报价信息'
  if (status === '报价审核' || status === '退回报价') return '报价员检查明细并提交审核'
  if (status === '审核通过') return '可继续下生产单或发送报价'
  if (status === '已发送' || status === '已导出') return '等待客户反馈或后续订单处理'
  return '根据当前状态继续处理'
}

export function QuoteDetailTaskSummary({ quote }: { quote: QuoteRow }) {
  const handler = handlerForQuote(quote)
  return (
    <section data-quote-detail-summary aria-label="当前处理摘要" className="rounded-lg border border-[#dce5e6] bg-white px-4 py-3">
      <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#607078]">当前状态</p>
          <div className="mt-1.5"><StatusBadge status={quote.status}>{displayQuoteStatus(quote.status) || '未知状态'}</StatusBadge></div>
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#607078]">待处理人</p>
          <div className="mt-1.5 min-h-7 text-sm">{handler ? <PersonBadge person={handler} /> : <span className="text-[#607078]">当前无需指定处理人</span>}</div>
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#607078]">下一步</p>
          <p className="mt-1.5 text-sm leading-5 text-[#40525b]">{nextActionForStatus(quote.status)}</p>
        </div>
      </div>
    </section>
  )
}
