import { lazy, Suspense } from 'react'
import { AsyncLoadBoundary } from './AsyncLoadBoundary'
import { WorkspaceLoading } from './WorkspaceLoading'
import { useOperationSettings } from './operationSettings'
import { submitQuoteProducts } from './quoteCreation'
import type { ImportedProduct } from './quoteImport'
import type { QuoteRow } from './quoteTypes'

const NewQuoteModal = lazy(() => import('./NewQuoteModal').then(({ NewQuoteModal }) => ({ default: NewQuoteModal })))
const QuoteOrderGridDialog = lazy(() => import('./QuoteOrderGridDialog').then(({ QuoteOrderGridDialog }) => ({ default: QuoteOrderGridDialog })))

export function QuoteCreateDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (quotes: QuoteRow[]) => void }) {
  const useGridCreateForms = useOperationSettings().useGridCreateForms
  const onSubmit = async (products: ImportedProduct[]) => {
    const { quotes, recordId } = await submitQuoteProducts(products)
    onCreated(quotes)
    onClose()
    return recordId
  }
  return <AsyncLoadBoundary title="新建报价加载失败" description="报价弹窗资源未能加载，请重新加载页面后再试。"><Suspense fallback={<WorkspaceLoading />}>
    {useGridCreateForms ? <QuoteOrderGridDialog onClose={onClose} onSubmit={onSubmit} /> : <NewQuoteModal onClose={onClose} onSubmit={onSubmit} />}
  </Suspense></AsyncLoadBoundary>
}
