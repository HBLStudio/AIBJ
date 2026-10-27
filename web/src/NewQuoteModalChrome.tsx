import { FileSpreadsheet, ImagePlus, X } from 'lucide-react'
import { useEffect, useRef } from 'react'

export type ImportTab = 'single' | 'multiple' | 'excel'

export const importTabs: ImportTab[] = ['single', 'multiple', 'excel']

export function moveImportTab(current: ImportTab, direction: 'next' | 'previous') {
  const index = importTabs.indexOf(current)
  const offset = direction === 'next' ? 1 : -1
  return importTabs[(index + offset + importTabs.length) % importTabs.length]
}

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
  const tabRefs = useRef<Partial<Record<ImportTab, HTMLButtonElement | null>>>({})
  const keyboardTarget = useRef<ImportTab | null>(null)
  useEffect(() => {
    if (keyboardTarget.current !== tab) return
    tabRefs.current[tab]?.focus()
    keyboardTarget.current = null
  }, [tab])
  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    const next = moveImportTab(tab, event.key === 'ArrowRight' ? 'next' : 'previous')
    keyboardTarget.current = next
    onTabChange(next)
  }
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
        <div role="tablist" aria-label="新建报价方式" className="flex min-w-0">
        <button
          type="button"
          id="new-quote-tab-single"
          ref={(element) => { tabRefs.current.single = element }}
          role="tab"
          aria-selected={tab === 'single'}
          aria-controls="new-quote-panel"
          tabIndex={tab === 'single' ? 0 : -1}
          disabled={busy}
          onClick={() => onTabChange('single')}
          onKeyDown={handleTabKeyDown}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'single' ? 'border-[#087f68] text-[#087f68]' : 'border-transparent text-[#607078]'}`}
        >
          <ImagePlus size={16} className="mr-2 inline" />
          单图上传
        </button>
        <button
          type="button"
          id="new-quote-tab-multiple"
          ref={(element) => { tabRefs.current.multiple = element }}
          role="tab"
          aria-selected={tab === 'multiple'}
          aria-controls="new-quote-panel"
          tabIndex={tab === 'multiple' ? 0 : -1}
          disabled={busy}
          onClick={() => onTabChange('multiple')}
          onKeyDown={handleTabKeyDown}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'multiple' ? 'border-[#087f68] text-[#087f68]' : 'border-transparent text-[#607078]'}`}
        >
          <ImagePlus size={16} className="mr-2 inline" />
          多图上传
        </button>
        <button
          type="button"
          id="new-quote-tab-excel"
          ref={(element) => { tabRefs.current.excel = element }}
          role="tab"
          aria-selected={tab === 'excel'}
          aria-controls="new-quote-panel"
          tabIndex={tab === 'excel' ? 0 : -1}
          disabled={busy}
          onClick={() => onTabChange('excel')}
          onKeyDown={handleTabKeyDown}
          className={`border-b-2 px-4 py-3 text-sm font-semibold ${tab === 'excel' ? 'border-[#087f68] text-[#087f68]' : 'border-transparent text-[#607078]'}`}
        >
          <FileSpreadsheet size={16} className="mr-2 inline" />
          Excel 导入
        </button>
        </div>
      </div>
    </>
  )
}
