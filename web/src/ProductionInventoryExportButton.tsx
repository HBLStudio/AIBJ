import { useRef, useState } from 'react'
import { FileOutput } from 'lucide-react'
import { MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS } from '../../shared/production-inventory-export'
import { requestBlob, ApiError } from './apiClient'
import { downloadBlob } from './downloadFile'
import { useOperationCenter } from './OperationCenter'
import { UiButton } from './UiButton'

export function ProductionInventoryExportButton({ selectedIds, selecting }: { selectedIds: Set<string>; selecting: boolean }) {
  const startOperation = useOperationCenter()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const tooMany = selectedIds.size > MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS
  const run = () => {
    if (busyRef.current || selecting || !selectedIds.size || tooMany) return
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
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds: ids }),
          })
          downloadBlob(result.blob, result.fileName || '库存SKU.xlsx')
          setStage('finish')
          return ids[0]
        } catch (error) {
          if (error instanceof ApiError && error.code === 'production_inventory_export_required') {
            const details = error.details
            if (typeof details === 'string') throw new Error(`导出失败，请补齐必填字段：${details}${error.requestId ? `。请求 ID：${error.requestId}` : ''}`)
          }
          throw error
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      },
    })
  }
  return <UiButton icon={FileOutput} disabled={busy || selecting || !selectedIds.size || tooMany} title={tooMany ? `一次最多导出 ${MAX_PRODUCTION_INVENTORY_EXPORT_RECORDS} 条` : '按库存 SKU 模板导出所选生产单'} onClick={run}>{busy ? '正在导出…' : '批量导出'}</UiButton>
}
