import { useRef } from 'react'
import { Download, Upload } from 'lucide-react'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { PRODUCTION_GRID_TEMPLATE, type GridRow } from './productionOrderGridModel'
import { downloadStaticFile } from './downloadFile'
import { UiButton } from './UiButton'

const templateName = PRODUCTION_GRID_TEMPLATE

export function ProductionGridExcelActions({ disabled, onBusy, onImported, onError }: {
  disabled: boolean; onBusy: (busy: boolean) => void
  onImported: (rows: GridRow[]) => void; onError: (message: string) => void
}) {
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
      () => downloadStaticFile(`/${templateName}`, templateName), '模板下载失败，请重试。',
    )}>下载 Excel 模板</UiButton>
    <UiButton icon={Upload} disabled={disabled} onClick={() => input.current?.click()}>导入 Excel</UiButton>
    <input ref={input} type="file" accept=".xlsx" aria-label="导入生产单 Excel" className="hidden" disabled={disabled}
      onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void run(async () => {
          if (file.size > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
          const { parseProductionOrderGridBuffer } = await import('./productionOrderGridImport')
          onImported(await parseProductionOrderGridBuffer(file.name, await file.arrayBuffer()))
        }, 'Excel 解析失败，请检查文件是否损坏并重新导入。')
      }} />
  </>
}
