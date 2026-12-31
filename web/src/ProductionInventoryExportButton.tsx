import { useRef, useState } from 'react'
import { FileOutput } from 'lucide-react'
import { MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS } from '../../shared/production-inventory-export'
import { requestBlob } from './apiClient'
import { downloadBlob } from './downloadFile'
import { useOperationCenter } from './OperationCenter'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'
import type { ProductionExportListOrder } from '../../shared/production-export-order'

export function ProductionInventoryExportButton({ selectedIds, singleRecord, listOrder }: { selectedIds: Set<string>; singleRecord: boolean; listOrder: ProductionExportListOrder }) {
  const startOperation = useOperationCenter()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const tooMany = selectedIds.size > MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS
  const run = () => {
    if (busyRef.current || !selectedIds.size || tooMany) return
    const ids = [...selectedIds]
    busyRef.current = true
    setBusy(true)
    startOperation({
      label: `导出库存 SKU（${ids.length} 条）`, recordIds: ids,
      links: [{ href: `/production-orders/${encodeURIComponent(ids[0]!)}`, label: '查看生产单' }],
      successMessage: '库存 SKU 导出完成', successDetail: 'Excel 文件已生成并开始下载。',
      execute: async ({ setStage }) => {
        try {
          setStage('process')
          const result = await requestBlob('/api/production-workspace/inventory-export', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds: ids, listOrder }),
          })
          downloadBlob(result.blob, result.fileName || '库存SKU.xlsx')
          setStage('finish')
          return ids[0]
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      },
    })
  }
  const title = tooMany ? `一次最多导出 ${MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS} 条` : singleRecord ? '按库存 SKU 模板导出当前生产单' : '按库存 SKU 模板导出所选生产单'
  const label = singleRecord ? '按库存 SKU 模板导出本单' : '按库存 SKU 模板导出'
  return <UiButton icon={FileOutput} disabled={busy || !selectedIds.size || tooMany} title={title} onClick={run}>{busy ? '正在导出…' : label}</UiButton>
}
