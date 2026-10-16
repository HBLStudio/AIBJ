import { ClipboardPaste, FileSpreadsheet, ImagePlus } from 'lucide-react'
import { useState, type ChangeEvent, RefObject } from 'react'
import { downloadStaticFile } from './downloadFile'
import type { ImportTab } from './NewQuoteModalChrome'
import { QUOTE_IMPORT_TEMPLATE_FILE_NAME, QUOTE_IMPORT_TEMPLATE_PATH } from './quoteImport'
import { UiButton } from './UiButton'

export function NewQuoteImportPanel({
  tab,
  busy,
  pasteHover,
  onPasteHoverChange,
  fileInput,
  excelInput,
  onImagesSelected,
  onExcelChange,
}: {
  tab: ImportTab
  busy: boolean
  pasteHover: boolean
  onPasteHoverChange: (hover: boolean) => void
  fileInput: RefObject<HTMLInputElement | null>
  excelInput: RefObject<HTMLInputElement | null>
  onImagesSelected: (files: File[]) => void
  onExcelChange: (event: ChangeEvent<HTMLInputElement>) => void
}) {
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')
  const downloadTemplate = async () => {
    if (busy || downloading) return
    setDownloading(true)
    setDownloadError('')
    try {
      await downloadStaticFile(QUOTE_IMPORT_TEMPLATE_PATH, QUOTE_IMPORT_TEMPLATE_FILE_NAME)
    } catch (reason) {
      setDownloadError(reason instanceof Error ? reason.message : '模板下载失败，请稍后重试。')
    } finally {
      setDownloading(false)
    }
  }
  return (
    <>
      {tab !== 'excel' && (
        <div
          onMouseEnter={() => onPasteHoverChange(true)}
          onMouseLeave={() => onPasteHoverChange(false)}
          className={`mb-5 flex min-h-[176px] items-center rounded-lg border border-dashed p-5 transition ${
            pasteHover
              ? 'cursor-copy border-[#087f68] bg-[#e8f8f1] shadow-[inset_0_0_0_2px_rgba(8,127,104,0.14)]'
              : 'border-[#9bcfc0] bg-[#f5fcf9]'
          }`}
        >
          <div className="w-full text-center">
            <div className="flex items-center justify-center gap-2">
              <ImagePlus size={24} className="text-[#4aa183]" />
              <ClipboardPaste size={24} className="text-[#4aa183]" />
            </div>
            <h3 className="mt-2 font-semibold text-[#1f5f46]">选择或粘贴图片</h3>
            <p className="mt-1 text-xs text-[#607078]">
              {tab === 'single' ? '每张图片视为一个产品' : '每次选择或粘贴的图片视为一个产品'}
            </p>
            <UiButton
              type="button"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              className="mt-3 gap-2"
             variant="primary" size="md">
              <ImagePlus size={16} />
              选择图片
            </UiButton>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(event) => {
                onImagesSelected(Array.from(event.target.files ?? []))
                event.target.value = ''
              }}
            />
            <p className="mt-2 text-xs text-[#8a979d]">鼠标移入框内后可直接按 Ctrl+V</p>
          </div>
        </div>
      )}
      {tab === 'excel' && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#dbe8e2] bg-[#f7fcf9] p-4">
          <div>
            <h3 className="font-semibold text-[#1f5f46]">导入产品数据</h3>
            <p className="mt-1 text-xs leading-5 text-[#607078]">每一行识别为一款产品，同一行的多张图片归为一款。</p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || downloading}
              onClick={() => { void downloadTemplate() }}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-[#9bcfc0] bg-white px-3 text-sm font-semibold text-[#087f68] hover:bg-[#ecfaf4] disabled:opacity-50"
            >
              <FileSpreadsheet size={16} />
              下载模板
            </button>
            <UiButton
              type="button"
              disabled={busy}
              onClick={() => excelInput.current?.click()}
              className="gap-2"
             variant="primary" size="md">
              <FileSpreadsheet size={16} />
              选择 Excel
            </UiButton>
            <input ref={excelInput} type="file" accept=".xlsx,.xls" className="hidden" onChange={onExcelChange} />
          </div>
          {downloadError && (
            <p role="alert" className="mt-3 w-full text-sm text-[#a94a36]">{downloadError}</p>
          )}
        </div>
      )}
    </>
  )
}
