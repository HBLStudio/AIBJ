type StatusTone = { wrap: string; dot: string }

const startTone: StatusTone = { wrap: 'bg-[#eef6f8] text-[#2d6a7e]', dot: 'bg-[#4f90a8]' }
const reviewTone: StatusTone = { wrap: 'bg-[#fff7eb] text-[#8a5b13]', dot: 'bg-[#d39a2a]' }
const successTone: StatusTone = { wrap: 'bg-[#eaf8f3] text-[#087f68]', dot: 'bg-[#087f68]' }
const returnTone: StatusTone = { wrap: 'bg-[#fff7f5] text-[#a94a36]', dot: 'bg-[#c45c48]' }
const followerReturnTone: StatusTone = { wrap: 'bg-[#f6f1ff] text-[#6844a3]', dot: 'bg-[#7b63b0]' }
const mutedTone: StatusTone = { wrap: 'bg-[#f4f6f6] text-[#607078]', dot: 'bg-[#9aa8ad]' }

const statusBadgeTones: Record<string, StatusTone> = {
  业务确认: startTone,
  报价处理: startTone,
  报价审核: reviewTone,
  老板审核: reviewTone,
  审核通过: successTone,
  已发送: successTone,
  已导出: successTone,
  已识别: successTone,
  识别成功: successTone,
  退回业务: returnTone,
  退回报价: returnTone,
  退回跟单: followerReturnTone,
  草稿: mutedTone,
  待补充: mutedTone,
  未设置: mutedTone,
  待计算: mutedTone,
  未下发: reviewTone,
  已下发: successTone,
  已变更: startTone,
  已撤回: reviewTone,
  待提交CAD: reviewTone,
  待确认CAD: reviewTone,
  待确认供应商: startTone,
  工费确认中: startTone,
  待合同下单: startTone,
  待寄回样品: startTone,
  待提交样品图: reviewTone,
  待确认样品: startTone,
  待重新做判断: returnTone,
  待确认作废: returnTone,
  跟进中: startTone,
  已完成: successTone,
  已作废: mutedTone,
  作废: mutedTone,
}

export function statusBadgeTone(status: string) {
  return statusBadgeTones[status] ?? reviewTone
}

export function StatusBadge({ children, status }: { children: string; status?: string }) {
  const tone = statusBadgeTone(status ?? children)
  return (
    <span data-status={children} className={`inline-flex items-center gap-1.5 rounded-md px-2 py-[3px] text-[12px] font-medium leading-4 ${tone.wrap}`}>
      <span className={`size-2 shrink-0 rounded-full ${tone.dot}`} aria-hidden="true" />
      {children}
    </span>
  )
}
