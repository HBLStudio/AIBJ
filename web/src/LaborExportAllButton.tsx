import { useRef, useState } from 'react'
import { FileOutput } from 'lucide-react'
import { LABOR_LIST_EXPORT_PATH } from '../../shared/labor-list-export'
import { requestBlob } from './apiClient'
import { downloadBlob } from './downloadFile'
import { useOperationCenter } from './OperationCenter'
import { WorkspaceActionButton as UiButton } from './WorkspaceActionButton'

export function LaborExportAllButton({ enabled, scope }: { enabled: boolean; scope?: string }) {
  const startOperation = useOperationCenter()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  if (!enabled) return null

  const run = () => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    startOperation({
      label: '一键导出全部',
      entityPath: 'labor-fee',
      successMessage: '工费审核全部导出完成',
      successDetail: 'Excel 文件已生成并开始下载。',
      execute: async ({ setStage }) => {
        try {
          setStage('process')
          const result = await requestBlob(LABOR_LIST_EXPORT_PATH + (scope === 'test' ? '?scope=test' : ''), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({}),
          }, 900_000)
          downloadBlob(result.blob, result.fileName || '工费审核全部.xlsx')
          setStage('finish')
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      },
    })
  }

  return <UiButton icon={FileOutput} disabled={busy} aria-busy={busy} title="导出当前正式或测试范围全部有权查看的工费，包含产品图，不受勾选、分页、搜索、筛选或隐藏列影响" onClick={run}>{busy ? '正在导出全部…' : '导出全部（含图）'}</UiButton>
}
