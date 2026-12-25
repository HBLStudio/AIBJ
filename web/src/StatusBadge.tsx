type StatusTone = { wrap: string; dot: string }

const startTone: StatusTone = { wrap: 'bg-[#eef6f8] text-[#2d6a7e]', dot: 'bg-[#4f90a8]' }
const reviewTone: StatusTone = { wrap: 'bg-[#fff7eb] text-[#8a5b13]', dot: 'bg-[#d39a2a]' }
const warningTone: StatusTone = { wrap: 'bg-warning-surface text-warning', dot: 'bg-warning' }
const successTone: StatusTone = { wrap: 'bg-brand-surface text-brand', dot: 'bg-brand' }
const dangerTone: StatusTone = { wrap: 'bg-danger-surface text-danger', dot: 'bg-danger' }
const mutedTone: StatusTone = { wrap: 'bg-[#f4f6f6] text-muted', dot: 'bg-[#9aa8ad]' }

const statusBadgeTones: Record<string, StatusTone> = {
  业务确认: startTone,
  业务审核中: startTone,
  报价处理: startTone,
  工费核算中: startTone,
  报价审核: reviewTone,
  报价核算中: reviewTone,
  老板审核: reviewTone,
  工费终审中: reviewTone,
  审核通过: successTone,
  报价已通过: successTone,
  工费已通过: successTone,
  已发送: successTone,
  已导出: successTone,
  已识别: successTone,
  识别成功: successTone,
  退回业务: warningTone,
  退回提交: warningTone,
  退回报价: warningTone,
  已退回核算: warningTone,
  退回跟单: warningTone,
  已退回跟单: warningTone,
  草稿: mutedTone,
  待补充: mutedTone,
  未设置: mutedTone,
  待计算: mutedTone,
  未下发: reviewTone,
  待下发: reviewTone,
  已下发: successTone,
  已变更: startTone,
  变更待下发: reviewTone,
  已变更已下发: successTone,
  变更已重发: successTone,
  已撤回: warningTone,
  待提交变更: warningTone,
  待提交CAD: reviewTone,
  待确认CAD: reviewTone,
  待确认供应商: startTone,
  工费确认中: startTone,
  待合同下单: startTone,
  待下发合同: startTone,
  待提交模具影像: reviewTone,
  待确认模具影像: reviewTone,
  待提交样品图: reviewTone,
  待确认样品: startTone,
  待重新做判断: warningTone,
  待确认暂停: warningTone,
  跟单确认暂停: warningTone,
  已暂停: warningTone,
  已暂停生产: warningTone,
  待确认启用: warningTone,
  跟单确认启用: warningTone,
  待确认作废: warningTone,
  跟进中: startTone,
  已完成: successTone,
  已作废: dangerTone,
  入库发货: successTone,
  已入库发货: successTone,
  已转大货: successTone,
  流程完成: successTone,
  退货: dangerTone,
  已退货: dangerTone,
  作废: dangerTone,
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
