import { lazy, Suspense, useRef } from 'react'
import { AsyncLoadBoundary } from './AsyncLoadBoundary'
import { WorkspaceLoading } from './WorkspaceLoading'
import { useOperationSettings } from './operationSettings'
import { createQuoteSubmissionSession, submitQuoteProducts, type QuoteSubmissionSession } from './quoteCreation'
import { quoteCreationSummary, quoteFailureLabel, type QuoteCreationResult } from './quoteCreationResult'
import { useOperationCenter } from './OperationCenter'
import type { ImportedProduct } from './quoteImport'
import type { QuoteRow } from './quoteTypes'

const NewQuoteModal = lazy(() => import('./NewQuoteModal').then(({ NewQuoteModal }) => ({ default: NewQuoteModal })))
const QuoteOrderGridDialog = lazy(() => import('./QuoteOrderGridDialog').then(({ QuoteOrderGridDialog }) => ({ default: QuoteOrderGridDialog })))

export function QuoteCreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (quotes: QuoteRow[]) => void }) {
  const useGridCreateForms = useOperationSettings().useGridCreateForms
  const session = useRef<QuoteSubmissionSession | null>(null)
  const pending = useRef<Promise<QuoteCreationResult> | null>(null)
  const startOperation = useOperationCenter()
  const onSubmit = (products: ImportedProduct[]) => {
    if (pending.current) return pending.current
    session.current ??= createQuoteSubmissionSession()
    pending.current = new Promise<QuoteCreationResult>((resolve, reject) => {
      startOperation({ label: '保存报价', recordTitle: `${products.length} 款产品`, failureFeedback: 'inline', execute: async ({ setStage }) => {
        let result: QuoteCreationResult
        try {
          setStage('process')
          result = await submitQuoteProducts(products, session.current!)
          if (result.quotes.length) onCreated(result.quotes)
          setStage('finish')
          resolve(result)
        } catch (reason) { reject(reason); throw reason }
        if (result.failures.length) throw new Error(`${quoteCreationSummary(result)}\n${result.failures.map((failure) => `${quoteFailureLabel(failure)}：${failure.message}${failure.requestId ? ` 请求 ID：${failure.requestId}` : ''}`).join('\n')}`)
        onClose()
        return result.recordId
      } })
    }).finally(() => { pending.current = null })
    return pending.current
  }
  return <AsyncLoadBoundary title="新建报价加载失败" description="报价弹窗资源未能加载，请重新加载页面后再试。"><Suspense fallback={<WorkspaceLoading />}>
    {useGridCreateForms ? <QuoteOrderGridDialog onClose={onClose} onSubmit={onSubmit} /> : <NewQuoteModal onClose={onClose} onSubmit={onSubmit} />}
  </Suspense></AsyncLoadBoundary>
}
