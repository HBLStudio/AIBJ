import { FileSpreadsheet, ImagePlus, X } from 'lucide-react'

export type ImportTab = 'single' | 'multiple' | 'excel'

export function NewQuoteModalChrome({
  tab,
  busy,
  onClose,
  onTabChange,
}: {
  tab: ImportTab
  busy: boolean
  onClose: () => void
  onTabChange: (tab: ImportTab) => void
}) {
  return (
    <>
      <header className="flex items-center justify-between border-b border-[#e5ebec] px-6 py-4">
        <h2 id="new-quote-title" className="text-xl font-semibold text-[#1f3038]">新建报价</h2>
        <button
          type="button"
          aria-label="关闭弹窗"
          onClick={onClose}
          disabled={busy}
          className="grid size-9 place-items-center rounded-md border border-[#dce5e6] text-[#607078] hover:bg-[#f4f7f6] disabled:opacity-50"
        >
          <X size={17} />
        </button>
      </header>
      <div className="flex border-b border-[#e5ebec] px-6">
        <button
          type="button"
          disabled={busy}
          onClick={() => onTabChange('single')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'single' ? 'border-[#087f68] text-[#087f68]' : 'border-transparent text-[#607078]'}`}
        >
          <ImagePlus size={16} className="mr-2 inline" />
          单图上传
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onTabChange('multiple')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'multiple' ? 'border-[#087f68] text-[#087f68]' : 'border-transparent text-[#607078]'}`}
        >
          <ImagePlus size={16} className="mr-2 inline" />
          多图上传
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onTabChange('excel')}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'excel' ? 'border-[#087f68] text-[#087f68]' : 'border-transparent text-[#607078]'}`}
        >
          <FileSpreadsheet size={16} className="mr-2 inline" />
          Excel 导入
        </button>
      </div>
    </>
  )
}
