import { useRef, useState } from 'react'
import { ProductionOrderGridDialog } from './ProductionOrderGridDialog'
import { productionWorkspaceCreationRoles, type ProductionCreationRole } from '../../shared/production-creation-role'
import { clearProductionGridDraft, loadProductionGridDraft, saveProductionGridDraft } from './productionDraftStorage'

export function ProductionManualDialog({ roleCodes = ['sales'], authorizedRoles, currentUnionId, onClose, onCreated }: { roleCodes?: string[]; authorizedRoles?: ProductionCreationRole[]; currentUnionId?: string | null; onClose: () => void; onCreated: (orderId: string) => void }) {
  const allowed = productionWorkspaceCreationRoles(roleCodes, authorizedRoles).includes('sales')
  const initial = useRef(loadProductionGridDraft(currentUnionId, 'sales'))
  const [draftNotice, setDraftNotice] = useState(Boolean(initial.current?.hadAttachments))
  const notice = draftNotice ? <div className="mt-3 flex items-center gap-3 text-sm">
    <span role="status" className="rounded bg-warning-surface px-2 py-1 text-xs text-warning">已恢复本浏览器内 24 小时内的草稿；附件需重新选择。</span>
    <button type="button" className="text-xs font-medium text-danger underline" onClick={() => { clearProductionGridDraft(currentUnionId, 'sales'); setDraftNotice(false) }}>清除草稿</button>
  </div> : undefined
  return <ProductionOrderGridDialog creationRole={allowed ? 'sales' : null} identityControls={notice} initialRows={initial.current?.rows}
    onRowsChange={(rows) => { if (allowed) saveProductionGridDraft(currentUnionId, 'sales', rows) }} onClose={onClose}
    onCreated={(id) => { clearProductionGridDraft(currentUnionId, 'sales'); onCreated(id) }} />
}
