import type { BatchSubmitReviewItem, BatchSubmitReviewResult } from './QuoteBatchSubmitReviewDialog'
import { readableApiError } from './errorMessages'
import { requestQuoteActionWithReconciliation } from './quoteActionReconcile'

export async function submitQuoteReviewBatch(
  items: BatchSubmitReviewItem[],
  targetUnionId: string,
  urgent: boolean,
): Promise<BatchSubmitReviewResult> {
  const results = new Array<{ recordId: string; message: string | null }>(items.length)
  let nextIndex = 0
  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++
      const item = items[index]!
      try {
        await requestQuoteActionWithReconciliation(item.recordId, {
          action: 'submit_review', targetUnionId, ...(urgent ? { urgent: true } : {}),
        })
        results[index] = { recordId: item.recordId, message: null }
      } catch (cause) {
        results[index] = { recordId: item.recordId, message: readableApiError(cause, '提交失败，请稍后重试。') }
      }
    }
  }
  // Keep each slot until its write and any follow-up state check have finished.
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker))
  return {
    submittedIds: results.filter((result) => !result.message).map((result) => result.recordId),
    failures: results.filter((result): result is { recordId: string; message: string } => Boolean(result.message)),
  }
}
