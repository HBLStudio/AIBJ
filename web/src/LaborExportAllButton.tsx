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
      label: '导出全部可查的审核通过工费（不含图片）',
      entityPath: 'labor-fee',
      successMessage: '审核通过工费无图导出完成',
      successDetail: 'Excel 文件已生成并开始下载。',
      execute: async ({ setStage }) => {
        try {
          setStage('process')
          const query = new URLSearchParams()
          if (scope === 'test') query.set('scope', 'test')
          const queryString = query.toString()
          const result = await requestBlob(LABOR_LIST_EXPORT_PATH + (queryString ? `?${queryString}` : ''), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({}),
          }, 900_000)
          downloadBlob(result.blob, result.fileName || '确认工费.xlsx')
          setStage('finish')
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      },
    })
  }

  return <UiButton icon={FileOutput} disabled={busy} aria-busy={busy} title="使用确认工费模板导出当前正式或测试范围内全部有权查看且已审核通过的工费，不含图片，不受勾选、分页、搜索、其他筛选或隐藏列影响" onClick={run}>{busy ? '正在导出全部已通过工费…' : '导出全部可查的审核通过工费（不含图片）'}</UiButton>
}
