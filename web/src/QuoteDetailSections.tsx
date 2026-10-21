import type { QuoteCalculation } from '../../shared/quote-calculation'
import type { DetailRow } from './quote-detail-model'
import { QuoteDetailRows } from './QuoteDetailRows'
import { QuoteOperationRecords } from './QuoteOperationRecords'
import type { QuoteRow } from './quoteTypes'

export function QuoteDetailSections({ quote, quoteId, isSalesView, canEdit, canConfigureReferenceTables, calculationFieldOverrides, syncRows, operationRecordsRefreshKey, onSaveStateChange, onCalculationChange }: { quote: QuoteRow; quoteId: string; isSalesView: boolean; canEdit: boolean; canConfigureReferenceTables: boolean; calculationFieldOverrides: Record<string, unknown>; syncRows?: DetailRow[]; operationRecordsRefreshKey: number; onSaveStateChange: (state: { canSave: boolean; saving: boolean; save: () => Promise<boolean>; changeSeq?: number; dirtyLabels?: string[] }) => void; onCalculationChange: (calculation: QuoteCalculation) => void }) {
  return <>
    <QuoteDetailRows
      quoteId={quoteId}
      material={quote.material}
      style={quote.style}
      recognitionResult={quote.recognitionResult}
      recognitionDetails={quote.recognitionDetails ?? []}
      onSaveStateChange={onSaveStateChange}
      canConfigureReferenceTables={canConfigureReferenceTables}
      canEdit={canEdit}
      isSalesView={isSalesView}
      groupFilter={isSalesView ? undefined : ['珍珠费']}
      showQuoterFormula={!isSalesView}
      showDetailSection={isSalesView}
      onCalculationChange={onCalculationChange}
      calculationFieldOverrides={calculationFieldOverrides}
      syncRows={syncRows}
    />
    <QuoteOperationRecords recordId={quoteId} refreshKey={operationRecordsRefreshKey} />
  </>
}
