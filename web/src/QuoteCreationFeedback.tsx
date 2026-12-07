import { quoteCreationSummary, quoteFailureLabel, type QuoteCreationResult } from './quoteCreationResult'

export function QuoteCreationFeedback({ result }: { result: QuoteCreationResult | null }) {
  if (!result?.failures.length) return null
  return <div role="alert" aria-label="报价保存结果" className="mb-4 rounded-lg border border-[#f0c4ba] bg-danger-surface p-3 text-sm text-danger">
    <p className="font-semibold">{quoteCreationSummary(result)}</p>
    <p className="mt-1 text-xs">已保存的产品已移出表单。以下失败项保留了原内容和图片，请按每项提示处理后再次提交。</p>
    <ul className="mt-2 space-y-2">{result.failures.map((failure) => <li key={failure.productId} className="break-words border-t border-[#f0c4ba] pt-2 [overflow-wrap:anywhere]">
      <div className="flex items-start justify-between gap-2"><strong>{quoteFailureLabel(failure)}</strong><button type="button" className="shrink-0 underline" onClick={() => document.querySelector(`[data-product-id="${CSS.escape(failure.productId)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>定位</button></div>
      <p>{failure.message}</p>{failure.requestId && <p className="text-xs">请求 ID：{failure.requestId}</p>}
    </li>)}</ul>
  </div>
}
