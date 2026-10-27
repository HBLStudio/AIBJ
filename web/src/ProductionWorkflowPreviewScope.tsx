import { useContext, useMemo, useState, type ReactNode } from 'react'
import { ProductionWorkflowProgress } from './ProductionWorkflowProgress'
import { ProductionWorkflowPreviewContext, productionDetailWorkflowSteps, type ProductionWorkflowChoices } from './productionWorkflowPreview'
import type { ProductionDetail } from './productionWorkspaceTypes'

export function ProductionWorkflowPreviewProvider({ children }: { children: ReactNode }) {
  const [choices, setChoices] = useState<ProductionWorkflowChoices | null>(null)
  const value = useMemo(() => ({ choices, setChoices }), [choices])
  return <ProductionWorkflowPreviewContext.Provider value={value}>{children}</ProductionWorkflowPreviewContext.Provider>
}

export function ProductionDetailWorkflowProgress({ detail }: { detail: ProductionDetail }) {
  const choices = useContext(ProductionWorkflowPreviewContext)?.choices
  return <ProductionWorkflowProgress steps={productionDetailWorkflowSteps(detail, choices)} events={detail.workflowEvents} />
}
