import { useRef, useState } from 'react'
import { ProductionOrderGridDialog } from './ProductionOrderGridDialog'
import { PRODUCTION_CREATION_ROLES, productionCreationRoles, type ProductionCreationRole } from '../../shared/production-creation-role'
import type { GridRow } from './productionOrderGridModel'

export function ProductionManualDialog({ roleCodes = ['sales'], authorizedRoles, onClose, onCreated }: { roleCodes?: string[]; authorizedRoles?: ProductionCreationRole[]; onClose: () => void; onCreated: (orderId: string) => void }) {
  const available = productionCreationRoles(roleCodes).filter((role) => !authorizedRoles || authorizedRoles.includes(role))
  const [selectedRole, setRole] = useState<ProductionCreationRole | null>(available.length === 1 ? available[0]! : null)
  const role = selectedRole && available.includes(selectedRole) ? selectedRole : available.length === 1 ? available[0]! : null
  const [busy, setBusy] = useState(false)
  const drafts = useRef<Partial<Record<ProductionCreationRole, GridRow[]>>>({})
  const selector = <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
    <label className="flex items-center gap-2">建单身份
      {available.length === 1 ? <span aria-label="建单身份" className="rounded bg-[#e5f4ef] px-3 py-1.5 text-brand">{PRODUCTION_CREATION_ROLES.find(({ code }) => code === role)?.label}</span> : <select aria-label="建单身份" value={role ?? ''} disabled={busy || available.length < 2}
        onChange={(event) => { if (!busy) setRole(event.target.value as ProductionCreationRole) }}
        className="rounded-md border border-border bg-white px-3 py-1.5">
        <option value="" disabled>请选择建单身份</option>
        {PRODUCTION_CREATION_ROLES.filter(({ code }) => available.includes(code)).map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
      </select>}
    </label>
    <span className="text-xs text-muted">{!available.length ? '当前身份没有新建生产单权限。' : !role ? '请先选择本次建单身份。' : role === 'sales' ? '按正常生产流程创建；切换身份分别保留草稿。' : '创建后进入工费报价处理，仍需提交审核；切换身份分别保留草稿。'}</span>
  </div>
  return <ProductionOrderGridDialog key={role ?? 'choose'} creationRole={role} identityControls={selector}
    initialRows={role ? drafts.current[role] : undefined}
    onRowsChange={(rows) => { if (role) drafts.current[role] = rows }} onBusyChange={setBusy}
    onClose={onClose} onCreated={onCreated} />
}
