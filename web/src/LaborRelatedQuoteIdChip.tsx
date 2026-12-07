export function LaborRelatedQuoteIdChip({
  relatedQuoteId,
  canLink,
  onLink,
}: {
  relatedQuoteId: string | null
  canLink: boolean
  onLink?: () => void
}) {
  return (
    <>
      <span className="h-4 w-px bg-[#d7e5e0]" aria-hidden="true" />
      <span className="shrink-0 text-xs font-semibold text-muted">关联报价 ID</span>
      {relatedQuoteId && canLink ? (
        <button
          type="button"
          aria-label="修改关联报价"
          title="选错了可以点这里换一条"
          onClick={onLink}
          className="max-w-64 truncate text-sm font-bold text-brand underline decoration-border-strong underline-offset-2 hover:text-brand-hover"
        >
          {relatedQuoteId}
        </button>
      ) : relatedQuoteId ? (
        <code className="max-w-64 truncate text-sm font-bold text-[#123f34]" title={relatedQuoteId}>{relatedQuoteId}</code>
      ) : canLink ? (
        <button
          type="button"
          aria-label="选择关联报价"
          title="选择关联报价"
          onClick={onLink}
          className="max-w-64 truncate text-sm font-bold text-brand underline decoration-border-strong decoration-dashed underline-offset-2 hover:text-brand-hover"
        >
          选择报价
        </button>
      ) : (
        <code className="max-w-64 truncate text-sm font-bold text-[#123f34]" title="" />
      )}
    </>
  )
}
