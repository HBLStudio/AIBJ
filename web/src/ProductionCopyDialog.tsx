import { useEffect, useState } from 'react'
import { requestJson } from './apiClient'
import { canCopyProduction, productionCopyRow } from './productionCopy'
import type { ProductionDetail } from './productionWorkspaceTypes'
import type { GridRow } from './productionOrderGridModel'
import { ProductionOrderGridDialog } from './ProductionOrderGridDialog'

export function ProductionCopyDialog({ id, roles, unionId, onClose, onCreated }: { id: string; roles: string[]; unionId?: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const [rows, setRows] = useState<GridRow[]>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setError('')
    void requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(id)).then(async (detail) => {
      if (!canCopyProduction(detail, roles, unionId)) throw new Error('生产单状态或权限已变化，请刷新列表。')
      const row = await productionCopyRow(detail)
      if (active) setRows([row])
    }).catch(() => { if (active) setError('无法复制生产单，请检查权限、状态及附件后重试。') })
    return () => { active = false }
  }, [id, roles, unionId, attempt])
  if (rows) return <ProductionOrderGridDialog initialRows={rows} onClose={onClose} onCreated={onCreated} />
  return <div className="fixed inset-0 z-[100] grid place-items-center bg-black/30"><div role="dialog" aria-label="复制生产单" className="rounded-lg bg-white p-6 shadow-lg"><p role={error ? 'alert' : 'status'}>{error || '正在复制生产单及附件…'}</p>{error && <button className="mt-4 mr-4 text-brand" onClick={() => setAttempt((value) => value + 1)}>重试</button>}<button className="mt-4 text-brand" onClick={onClose}>取消</button></div></div>
}
