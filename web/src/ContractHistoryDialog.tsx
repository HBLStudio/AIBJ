import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, BadgeCheck, Clock3, Download, FileOutput, History, X } from 'lucide-react'
import { requestBlob, requestJson } from './apiClient'
import { formatLaborAmount } from './contractTypes'
import { formatBeijingDateTime } from './dateTime'
import { downloadBlob } from './downloadFile'
import { readableApiError } from './errorMessages'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'
import { CONTRACT_PENDING_CHANGE_LABEL } from '../../shared/contract-export-access'
import type { DocumentNode } from '../../shared/document-relationships'
import { DocumentHistoryViewSwitch } from './DocumentHistoryViewSwitch'
import { DocumentRelationshipTree } from './DocumentRelationshipTree'

type ContractHistory = {
  approvals: Array<{
    id: string
    label: string
    actorName: string | null
    beforeStatus: string | null
    afterStatus: string | null
    time: string
  }>
  exports: Array<{
    id: string
    exporterName: string | null
    exportedAt: string
    fileName: string
    previousStatus: string | null
    nextStatus: string | null
    downloadable: boolean
  }>
  changes: Array<{
    id: string
    changerName: string | null
    action: string
    beforeFinalPrice: string | null
    beforeFinalPlateFee: string | null
    afterFinalPrice: string | null
    afterFinalPlateFee: string | null
    changedAt: string
  }>
}

function displayActor(value: string | null) {
  return value?.trim() || '未知用户'
}

function displayStatus(value: string | null) {
  const status = value?.trim() || '未下发'
  return status === '已撤回' ? CONTRACT_PENDING_CHANGE_LABEL : status
}

function displayAmount(value: string | null, places = 2) {
  if (value === null || !value.trim()) return '未填写'
  const amount = Number(value)
  return Number.isFinite(amount) ? formatLaborAmount(amount, places) : value
}

function stopDialogBubble(event: MouseEvent) {
  event.stopPropagation()
}

function HistorySection({
  title,
  count,
  icon: Icon,
  children,
}: {
  title: string
  count: number
  icon: typeof BadgeCheck
  children: ReactNode
}) {
  return <section className="border-b border-[#e8eeee] py-4 last:border-b-0">
    <header className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#31434a]"><Icon size={16} className="text-[#087f68]" /><h3>{title}</h3><span className="tabular-nums text-xs font-normal text-[#607078]">{count}</span></header>
    {children}
  </section>
}

function EmptyHistory({ label }: { label: string }) {
  return <p className="py-3 text-sm text-[#829197]">暂无{label}</p>
}

export function ContractHistoryDialog({ recordId, recordLabel, record, initialRelationships = false, onClose }: { recordId: string; recordLabel: string; record: DocumentNode; initialRelationships?: boolean; onClose: () => void }) {
  const [relationships, setRelationships] = useState(initialRelationships)
  const [history, setHistory] = useState<ContractHistory | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)
  const [downloadingExportId, setDownloadingExportId] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const downloadControllerRef = useRef<AbortController | null>(null)
  const dialogRef = useRef<HTMLElement>(null)
  useNewQuoteDialogFocus(dialogRef, false, onClose)

  useEffect(() => {
    const elements = [document.documentElement, document.body]
    const previous = elements.map((element) => ({ overflow: element.style.overflow, overscroll: element.style.overscrollBehavior }))
    elements.forEach((element) => { element.style.overflow = 'hidden'; element.style.overscrollBehavior = 'none' })
    return () => elements.forEach((element, index) => {
      element.style.overflow = previous[index].overflow
      element.style.overscrollBehavior = previous[index].overscroll
    })
  }, [])

  useEffect(() => {
    if (relationships) return
    const controller = new AbortController()
    downloadControllerRef.current?.abort()
    downloadControllerRef.current = null
    setDownloadingExportId(null)
    setDownloadError(null)
    setLoading(true)
    setError(null)
    void requestJson<ContractHistory>(`/api/supplier-contracts/${encodeURIComponent(recordId)}/history`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setHistory(result) })
      .catch((reason) => { if (!controller.signal.aborted) setError(readableApiError(reason, '合同历史暂时无法读取。')) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => {
      controller.abort()
      const downloadController = downloadControllerRef.current
      downloadControllerRef.current = null
      downloadController?.abort()
    }
  }, [recordId, reload, relationships])

  const downloadExport = async (item: ContractHistory['exports'][number]) => {
    downloadControllerRef.current?.abort()
    const controller = new AbortController()
    downloadControllerRef.current = controller
    setDownloadingExportId(item.id)
    setDownloadError(null)
    try {
      const result = await requestBlob(`/api/supplier-contracts/${encodeURIComponent(recordId)}/exports/${encodeURIComponent(item.id)}/file`, { signal: controller.signal })
      if (controller.signal.aborted) return
      downloadBlob(result.blob, result.fileName || item.fileName)
    } catch (reason) {
      if (!controller.signal.aborted) setDownloadError(readableApiError(reason, '历史合同文件下载失败，请稍后重试。'))
    } finally {
      if (downloadControllerRef.current === controller) {
        downloadControllerRef.current = null
        setDownloadingExportId(null)
      }
    }
  }

  return createPortal(
    <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-3 sm:p-5" role="presentation" onMouseDown={stopDialogBubble} onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose() }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="contract-history-title" tabIndex={-1} className="ui-dialog flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-[#dce5e6] bg-white shadow-2xl shadow-[#17352b]/20" onMouseDown={stopDialogBubble} onClick={stopDialogBubble}>
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[#e8eeee] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 id="contract-history-title" className="flex items-center gap-2 text-base font-semibold text-[#263c43]"><History size={17} className="text-[#087f68]" />合同历史</h2>
            <p className="mt-1 truncate text-xs text-[#607078]">{recordLabel}</p>
          </div>
          <button type="button" aria-label="关闭合同历史" title="关闭" onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-md text-[#607078] hover:bg-[#f2f6f5]"><X size={17} /></button>
        </header>
        <DocumentHistoryViewSwitch relationships={relationships} onChange={setRelationships} />
        {relationships && <div className="min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5"><DocumentRelationshipTree record={record} /></div>}
        <div hidden={relationships} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5">
          {loading && <div className="flex min-h-32 items-center justify-center gap-2 text-sm text-[#607078]"><Clock3 size={16} className="animate-pulse" />正在读取历史…</div>}
          {!loading && error && <div role="alert" className="my-5 flex items-center justify-between gap-3 rounded-md border border-[#f2c7bf] bg-[#fff7f5] p-3 text-sm text-[#a94a36]"><span className="flex min-w-0 items-center gap-2"><AlertCircle size={16} className="shrink-0" />{error}</span><button type="button" onClick={() => setReload((value) => value + 1)} className="shrink-0 rounded-md border border-[#e2b4aa] bg-white px-3 py-1.5 text-xs font-medium">重试</button></div>}
          {!loading && !error && history && <>
            <HistorySection title="审批记录" count={history.approvals.length} icon={BadgeCheck}>
              {!history.approvals.length ? <EmptyHistory label="审批记录" /> : <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm"><thead className="text-xs text-[#607078]"><tr><th className="py-2 pr-4 font-medium">动作</th><th className="py-2 pr-4 font-medium">操作人</th><th className="py-2 pr-4 font-medium">合同状态变化</th><th className="py-2 font-medium">时间</th></tr></thead><tbody>{history.approvals.map((item) => <tr key={item.id} className="border-t border-[#edf1f2] text-[#52636a]"><td className="py-2.5 pr-4 font-medium text-[#31434a]">{item.label}</td><td className="py-2.5 pr-4">{displayActor(item.actorName)}</td><td className="py-2.5 pr-4">{displayStatus(item.beforeStatus)} <span className="px-1 text-[#607078]">→</span> {displayStatus(item.afterStatus)}</td><td className="py-2.5 tabular-nums text-xs">{formatBeijingDateTime(item.time) || '—'}</td></tr>)}</tbody></table></div>}
            </HistorySection>
            <HistorySection title="导出记录" count={history.exports.length} icon={FileOutput}>
              {!history.exports.length ? <EmptyHistory label="导出记录" /> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="text-xs text-[#607078]"><tr><th className="py-2 pr-4 font-medium">导出人</th><th className="py-2 pr-4 font-medium">导出时间</th><th className="py-2 pr-4 font-medium">导出前状态</th><th className="py-2 pr-4 font-medium">导出后状态</th><th className="py-2 font-medium">文件</th></tr></thead><tbody>{history.exports.map((item) => <tr key={item.id} className="border-t border-[#edf1f2] text-[#52636a]"><td className="py-2.5 pr-4">{displayActor(item.exporterName)}</td><td className="py-2.5 pr-4 tabular-nums text-xs">{formatBeijingDateTime(item.exportedAt) || '—'}</td><td className="py-2.5 pr-4">{displayStatus(item.previousStatus)}</td><td className="py-2.5 pr-4">{displayStatus(item.nextStatus)}</td><td className="max-w-[280px] py-2.5 text-xs">{item.downloadable ? <button type="button" onClick={() => void downloadExport(item)} disabled={downloadingExportId !== null} aria-label={`下载 ${item.fileName}`} title={item.fileName} className="inline-flex max-w-full items-center gap-1.5 text-left text-[#087f68] hover:underline disabled:cursor-wait disabled:opacity-50"><Download size={14} className="shrink-0" /><span className="truncate">{downloadingExportId === item.id ? '下载中…' : item.fileName}</span></button> : <><span className="block truncate text-[#65767d]" title={item.fileName}>{item.fileName}</span><span className="mt-0.5 block text-[11px] text-[#607078]">文件已缺失</span></>}</td></tr>)}</tbody></table></div>}
              {downloadError && <p role="alert" className="mt-2 rounded-md border border-[#f2c7bf] bg-[#fff7f5] px-3 py-2 text-xs text-[#a94a36]">{downloadError}</p>}
            </HistorySection>
            <HistorySection title="最终价格 / 版费变更" count={history.changes.length} icon={Clock3}>
              {!history.changes.length ? <EmptyHistory label="金额变更记录" /> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="text-xs text-[#607078]"><tr><th className="py-2 pr-4 font-medium">变更人</th><th className="py-2 pr-4 font-medium">变更时间</th><th className="py-2 pr-4 font-medium">最终价格</th><th className="py-2 font-medium">最终版费</th></tr></thead><tbody>{history.changes.map((item) => <tr key={item.id} className="border-t border-[#edf1f2] text-[#52636a]"><td className="py-2.5 pr-4">{displayActor(item.changerName)}</td><td className="py-2.5 pr-4 tabular-nums text-xs">{formatBeijingDateTime(item.changedAt) || '—'}</td><td className="py-2.5 pr-4 tabular-nums">{displayAmount(item.beforeFinalPrice, 3)} <span className="px-1 text-[#607078]">→</span> {displayAmount(item.afterFinalPrice, 3)}</td><td className="py-2.5 tabular-nums">{displayAmount(item.beforeFinalPlateFee)} <span className="px-1 text-[#607078]">→</span> {displayAmount(item.afterFinalPlateFee)}</td></tr>)}</tbody></table></div>}
            </HistorySection>
          </>}
        </div>
        <footer className="flex shrink-0 justify-end border-t border-[#e8eeee] bg-[#fbfcfc] px-4 py-3 sm:px-5"><button type="button" onClick={onClose} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-medium text-[#52645c] hover:bg-[#f2f6f5]">关闭</button></footer>
      </section>
    </div>,
    document.body,
  )
}
