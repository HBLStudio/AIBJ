import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink, X } from 'lucide-react'
import { useOpenLegacyRecordsInDialog } from './operationSettings'

type LegacyRecordLinkProps = {
  id?: string | null
  url?: string | null
  recordType: '报价' | '工费'
  className?: string
  emptyClassName?: string
}

export function LegacyRecordLink({ id, url, recordType, className, emptyClassName }: LegacyRecordLinkProps) {
  const openInDialog = useOpenLegacyRecordsInDialog()
  const [dialogOpen, setDialogOpen] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const text = id?.trim() ?? ''
  const href = url?.trim() ?? ''

  useEffect(() => {
    if (!dialogOpen) return
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setDialogOpen(false) }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [dialogOpen])

  if (!text) return <span className={emptyClassName ?? 'text-[#607078]'}>—</span>
  if (!href) return <span className={className} title={text}>{text}</span>

  return (
    <>
      <a
        href={href}
        target={openInDialog ? undefined : '_blank'}
        rel={openInDialog ? undefined : 'noopener noreferrer'}
        title={`打开旧系统${recordType} ${text}`}
        onClick={(event: MouseEvent<HTMLAnchorElement>) => {
          event.stopPropagation()
          if (openInDialog) {
            event.preventDefault()
            setDialogOpen(true)
          }
        }}
        onDoubleClick={(event: MouseEvent<HTMLAnchorElement>) => event.stopPropagation()}
        className={className}
      >
        {text}
      </a>
      {dialogOpen && createPortal(
        <div className="ui-overlay fixed inset-0 z-[130] grid place-items-center p-2 sm:p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDialogOpen(false) }}>
          <section role="dialog" aria-modal="true" aria-labelledby="legacy-record-title" className="ui-dialog flex h-[94vh] w-[96vw] max-w-[1500px] flex-col overflow-hidden rounded-lg border border-[#dce5e6] bg-white shadow-2xl shadow-[#17352b]/20">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#edf1f2] px-4 py-3 sm:px-5">
              <h2 id="legacy-record-title" className="min-w-0 truncate text-sm font-semibold text-[#2a3c45]">旧系统{recordType} · {text}</h2>
              <div className="flex shrink-0 items-center gap-1">
                <a href={href} target="_blank" rel="noopener noreferrer" aria-label="在新标签页打开旧系统记录" title="在新标签页打开" className="grid size-9 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5] hover:text-[#087f68]"><ExternalLink size={17} /></a>
                <button ref={closeRef} type="button" aria-label="关闭旧系统记录" title="关闭" onClick={() => setDialogOpen(false)} className="grid size-9 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={18} /></button>
              </div>
            </header>
            <div className="shrink-0 border-b border-[#e8eeee] bg-[#f7f9f8] px-4 py-2 text-xs leading-5 text-[#607078]">
              旧系统若显示拒绝连接，请用右上角按钮在新标签页打开；内嵌查看需旧系统允许 AIBJ 页面嵌入。
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-[#f7f9f8]">
              <iframe title={`旧系统${recordType} ${text}`} src={href} className="block h-full min-h-[620px] w-full min-w-[1100px] border-0" />
            </div>
          </section>
        </div>,
        document.body,
      )}
    </>
  )
}
