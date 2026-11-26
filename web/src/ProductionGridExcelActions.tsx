import { useRef } from 'react'
import { Download, Upload } from 'lucide-react'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { PRODUCTION_GRID_TEMPLATE, type GridRow, type ProductionGridHandler } from './productionOrderGridModel'
import { downloadStaticFile } from './downloadFile'
import { UiButton } from './UiButton'

import type { ProductionCreationRole } from '../../shared/production-creation-role'

export function ProductionGridExcelActions({ creationRole = 'sales', disabled, handlers = [], onBusy, onImported, onError }: {
  creationRole?: ProductionCreationRole; disabled: boolean; onBusy: (busy: boolean) => void
  handlers?: readonly ProductionGridHandler[]
  onImported: (rows: GridRow[]) => void; onError: (message: string) => void
}) {
  const templateName = creationRole === 'sales' ? PRODUCTION_GRID_TEMPLATE : creationRole === 'design_dev' ? '生产单表格导入模板-设计开发.xlsx' : '生产单表格导入模板-报价员.xlsx'
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  const run = async (action: () => Promise<void>, fallback: string) => {
    if (disabled || pending.current) return
    pending.current = true; onBusy(true); onError('')
    try { await action() }
    catch (reason) { onError(reason instanceof Error ? reason.message : fallback) }
    finally { pending.current = false; onBusy(false) }
  }
  return <>
    <UiButton icon={Download} disabled={disabled} onClick={() => void run(
      () => downloadStaticFile(`/${templateName}${creationRole === 'sales' ? '?v=20261125-bead' : ''}`, templateName), '模板下载失败，请重试。',
    )}>下载 Excel 模板</UiButton>
    <UiButton icon={Upload} disabled={disabled} onClick={() => input.current?.click()}>导入 Excel</UiButton>
    <input ref={input} type="file" accept=".xlsx" aria-label="导入生产单 Excel" className="hidden" disabled={disabled}
      onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void run(async () => {
          if (creationRole !== 'sales' && file.size > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
          const { parseProductionOrderGridBuffer } = await import('./productionOrderGridImport')
          onImported(await parseProductionOrderGridBuffer(file.name, await file.arrayBuffer(), creationRole, handlers))
        }, 'Excel 解析失败，请检查文件是否损坏并重新导入。')
      }} />
  </>
}
