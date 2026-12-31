import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, FileOutput, GripVertical, Search, X } from 'lucide-react'
import {
  MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS,
  PRODUCTION_CUSTOM_EXPORT_PATH,
  PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH,
  initialProductionCustomExportFields,
  moveProductionCustomExportField,
  normalizeProductionCustomExportFields,
  productionCustomExportFields,
  productionCustomExportLabel,
  sameProductionCustomExportFields,
} from '../../shared/production-custom-export'
import { requestBlob, requestJson } from './apiClient'
import { downloadBlob } from './downloadFile'
import { readableApiError } from './errorMessages'
import { useOperationCenter } from './OperationCenter'
import { UiButton } from './UiButton'
import { WorkspaceActionButton } from './WorkspaceActionButton'
import type { ProductionExportListOrder } from '../../shared/production-export-order'

type Access = { canSeeSupplier: boolean; canSeeConfirmedLaborFee: boolean }

export function ProductionCustomExportButton({
  ready, selectedIds, singleRecord, visibleFieldIds, canSeeSupplier, canSeeConfirmedLaborFee, listOrder,
}: {
  ready: boolean
  selectedIds: Set<string>
  singleRecord: boolean
  visibleFieldIds: string[]
  canSeeSupplier: boolean
  canSeeConfirmedLaborFee: boolean
  listOrder: ProductionExportListOrder
}) {
  const [target, setTarget] = useState<{ ids: string[]; singleRecord: boolean } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const title = !ready ? '列表加载完成后可以自定义导出' : !selectedIds.size ? '请先选择要导出的生产单' : singleRecord ? '选择字段后导出当前生产单，字段和顺序按账号保存' : '选择字段后导出所选生产单，字段和顺序按账号保存'
  return <>
    <WorkspaceActionButton icon={FileOutput} disabled={!ready || !selectedIds.size} title={title} onClick={(event) => {
      triggerRef.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : event.currentTarget
      setTarget({ ids: [...selectedIds], singleRecord })
    }}>{singleRecord ? '自定义导出当前生产单' : '自定义导出生产单'}</WorkspaceActionButton>
    {target && <ProductionCustomExportDialog exportIds={target.ids} singleRecord={target.singleRecord} visibleFieldIds={visibleFieldIds} canSeeSupplier={canSeeSupplier} canSeeConfirmedLaborFee={canSeeConfirmedLaborFee} listOrder={listOrder} onClose={() => { setTarget(null); triggerRef.current?.focus({ preventScroll: true }) }} />}
  </>
}

function ProductionCustomExportDialog({
  exportIds, singleRecord, visibleFieldIds, canSeeSupplier, canSeeConfirmedLaborFee, listOrder, onClose,
}: {
  exportIds: string[]
  singleRecord: boolean
  visibleFieldIds: string[]
  canSeeSupplier: boolean
  canSeeConfirmedLaborFee: boolean
  listOrder: ProductionExportListOrder
  onClose: () => void
}) {
  const startOperation = useOperationCenter()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const accessRef = useRef<Access>({ canSeeSupplier, canSeeConfirmedLaborFee })
  const visibleRef = useRef(visibleFieldIds)
  accessRef.current = { canSeeSupplier, canSeeConfirmedLaborFee }
  visibleRef.current = visibleFieldIds
  const [loadKey, setLoadKey] = useState(0)
  const [phase, setPhase] = useState<'loading' | 'ready'>('loading')
  const [loadError, setLoadError] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [fieldQuery, setFieldQuery] = useState('')
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [exportFeedback, setExportFeedback] = useState<{ text: string; error?: boolean } | null>(null)
  const canPersist = useRef(false)
  const chain = useRef(Promise.resolve())

  const persist = (fields: string[]) => {
    const request = [...fields]
    setSaveState('saving')
    chain.current = chain.current.then(async () => {
      setSaveState('saving')
      try {
        await requestJson(PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields: request }),
        })
        setSaveState('saved')
        setSaveError('')
      } catch (error) {
        setSaveState('error')
        setSaveError(readableApiError(error, '导出字段没有保存到当前账号，请重试。'))
      }
    })
    return chain.current
  }

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    const access = accessRef.current
    setPhase('loading')
    setLoadError('')
    ;(async () => {
      try {
        const saved = await requestJson<{ fields: string[] | null }>(PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH, { signal: controller.signal })
        if (!active) return
        const stored = saved.fields?.length ? normalizeProductionCustomExportFields(saved.fields, access.canSeeSupplier, access.canSeeConfirmedLaborFee) : []
        const fields = stored.length ? stored : initialProductionCustomExportFields(visibleRef.current, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
        canPersist.current = true
        setSelected(fields)
        setPhase('ready')
        if (stored.length) setSaveState('saved')
        else await persist(fields)
      } catch (error) {
        if (!active || controller.signal.aborted) return
        const fields = initialProductionCustomExportFields(visibleRef.current, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
        canPersist.current = false
        setSelected(fields)
        setLoadError(readableApiError(error, '暂时无法读取已保存的导出字段。本次按当前列表导出，不会覆盖账号里的配置。'))
        setPhase('ready')
      }
    })()
    return () => { active = false; controller.abort() }
  }, [loadKey])

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  const dismiss = () => {
    dialogRef.current?.close()
    onClose()
  }

  const fields = productionCustomExportFields(canSeeSupplier, canSeeConfirmedLaborFee)
  const exportFields = normalizeProductionCustomExportFields(selected, canSeeSupplier, canSeeConfirmedLaborFee)
  const matchingFields = fields.filter(({ label }) => label.toLowerCase().includes(fieldQuery.trim().toLowerCase()))
  const commit = (nextSelected: string[]) => {
    setSelected(nextSelected)
    if (!canPersist.current || !nextSelected.length || sameProductionCustomExportFields(exportFields, nextSelected)) return
    void persist(nextSelected)
  }
  const move = (source: string, target: string, placeAfter: boolean) => {
    commit(moveProductionCustomExportField(exportFields, source, target, placeAfter))
  }
  const moveBy = (id: string, index: number, delta: number) => {
    const neighbor = exportFields[index + delta]
    if (neighbor) move(id, neighbor, delta > 0)
  }
  const stopDragging = () => {
    setDragged(null)
    setDropTarget(null)
  }
  const useCurrentView = () => {
    const access = accessRef.current
    const fields = initialProductionCustomExportFields(visibleRef.current, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
    commit(fields)
  }
  const tooMany = exportIds.length > MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS
  const run = () => {
    if (busy || phase !== 'ready' || !exportIds.length || tooMany || !exportFields.length) return
    const ids = [...exportIds]
    const fields = [...exportFields]
    setExportFeedback(null)
    setBusy(true)
    startOperation({
      label: `自定义导出生产单（${ids.length} 条）`, recordIds: ids,
      links: [{ href: `/production-orders/${encodeURIComponent(ids[0]!)}`, label: '查看生产单' }],
      successMessage: '生产单自定义导出完成', successDetail: 'Excel 文件已生成并开始下载。',
      failureFeedback: 'inline',
      execute: async ({ setStage }) => {
        try {
          setStage('process')
          const result = await requestBlob(PRODUCTION_CUSTOM_EXPORT_PATH, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds: ids, fields, listOrder }),
          })
          downloadBlob(result.blob, result.fileName || '生产单自定义导出.xlsx')
          setStage('finish')
          setExportFeedback({ text: 'Excel 已开始下载。' })
          return ids[0]
        } catch (error) {
          setExportFeedback({ text: readableApiError(error, '导出失败，请重试。'), error: true })
          throw error
        } finally { setBusy(false) }
      },
    })
  }
  let saveText = '字段和顺序按当前账号保存。'
  if (loadError) saveText = loadError
  else if (saveState === 'error') saveText = saveError
  else if (saveState === 'saving') saveText = '正在保存到当前账号…'
  else if (phase === 'ready' && !exportFields.length) saveText = '请至少选择一列。清空会保留账号上次的配置。'

  const paneClass = 'flex min-h-48 min-w-0 flex-col overflow-hidden rounded-xl border border-border sm:min-h-0'
  const paneHeaderClass = 'flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-border bg-surface-muted px-2.5 py-1.5 text-sm sm:px-3'
  const textButtonClass = 'rounded px-2 py-1 text-xs font-medium text-brand hover:bg-brand-surface focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-40'
  const moveButtonClass = 'grid size-7 shrink-0 place-items-center rounded text-muted hover:bg-brand-surface hover:text-brand focus-visible:outline-2 focus-visible:outline-focus aria-disabled:opacity-40'

  return createPortal(
    <dialog ref={dialogRef} aria-label={singleRecord ? '自定义导出当前生产单' : '自定义导出'} data-production-preserve-rows onCancel={(event) => { event.preventDefault(); dismiss() }}
      onClick={(event) => { if (event.target === event.currentTarget) dismiss() }}
      className="ui-dialog m-auto h-[min(760px,calc(100dvh-20px))] w-[calc(100%-20px)] max-w-[820px] overflow-hidden rounded-xl border border-border bg-surface p-0 text-ink shadow-xl backdrop:bg-[#162237]/40 sm:h-[min(760px,calc(100dvh-32px))] sm:w-[calc(100%-32px)]">
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center justify-between border-b border-border px-3 py-3 sm:px-5 sm:py-4">
          <h2 className="text-lg font-semibold">{singleRecord ? '自定义导出当前生产单' : '自定义导出'}</h2>
          <button type="button" aria-label="关闭" onClick={dismiss} className="grid size-8 place-items-center rounded text-muted hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-focus"><X size={18} aria-hidden="true" /></button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4">
          <div className="shrink-0 rounded-lg border border-border bg-surface-muted px-3 py-2 text-[13px] leading-5 text-text">
            <p>{exportIds.length ? singleRecord ? '本次导出当前生产单。' : `本次导出已勾选的 ${exportIds.length} 条生产单。` : '请先选择要导出的生产单。'}{tooMany && ` 一次最多导出 ${MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS} 条。`}</p>
            <p className="text-muted">图片嵌入对应列，其他附件保留文件名；图片未能导出时会在单元格中注明。</p>
          </div>
          {phase === 'loading' ? <p role="status" className="px-2 py-4 text-sm text-muted">正在读取导出字段…</p> :
            <div className="grid shrink-0 gap-3 sm:min-h-0 sm:flex-1 sm:shrink sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
              <section aria-label="可选字段" className={`${paneClass} h-[min(38dvh,280px)] sm:h-auto`}>
                <div className={paneHeaderClass}>
                  <h3 className="font-semibold">可选字段</h3>
                  <button type="button" className={textButtonClass} disabled={exportFields.length === fields.length} onClick={() => commit([...new Set([...exportFields, ...fields.map(({ id }) => id)])])}>全选</button>
                </div>
                <label className="mx-2.5 mt-2 flex h-9 shrink-0 items-center gap-2 rounded-md border border-border px-2 text-muted focus-within:border-focus focus-within:ring-2 focus-within:ring-brand-surface-hover">
                  <Search size={15} className="shrink-0" aria-hidden="true" />
                  <input type="search" aria-label="搜索导出字段" placeholder="搜索字段" value={fieldQuery} onChange={(event) => setFieldQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none" />
                </label>
                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2" data-export-choices>
                  {matchingFields.map(({ id, label }) => {
                    const checked = exportFields.includes(id)
                    return <label key={id} className={`flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[13px] ${checked ? 'bg-brand-surface text-brand' : 'text-text hover:bg-surface-muted'}`}>
                      <input type="checkbox" className="size-4 shrink-0 accent-brand" checked={checked} aria-label={`导出${label}`} onChange={() => commit(checked ? exportFields.filter((field) => field !== id) : [...exportFields, id])} />
                      <span className="min-w-0 break-words">{label}</span>
                    </label>
                  })}
                  {!matchingFields.length && <p className="p-3 text-sm text-muted">没有匹配的字段</p>}
                </div>
              </section>
              <section aria-label="Excel 列顺序" className={`${paneClass} h-[min(42dvh,320px)] sm:h-auto`}>
                <div className={paneHeaderClass}>
                  <h3 className="font-semibold">Excel 列顺序</h3>
                  <div className="ml-auto flex flex-wrap items-center gap-1">
                    <button type="button" className={textButtonClass} disabled={!canPersist.current} onClick={useCurrentView}>使用当前列表字段</button>
                    <button type="button" className={textButtonClass} disabled={!exportFields.length} onClick={() => commit([])}>清空</button>
                  </div>
                </div>
                <ol aria-label="已选字段顺序" className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2" onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null) }}>
                  {exportFields.map((id, index) => {
                    const label = productionCustomExportLabel(id)
                    return <li key={id} data-export-field={id} data-export-selected="true"
                      onDragOver={(event) => {
                        if (!dragged || dragged === id) { setDropTarget(null); return }
                        event.preventDefault()
                        const bounds = event.currentTarget.getBoundingClientRect()
                        setDropTarget({ id, after: event.clientY >= bounds.top + bounds.height / 2 })
                      }}
                      onDrop={(event) => {
                        if (!dragged) return
                        event.preventDefault()
                        const bounds = event.currentTarget.getBoundingClientRect()
                        move(dragged, id, event.clientY >= bounds.top + bounds.height / 2)
                        stopDragging()
                      }}
                      className="relative grid min-h-8 grid-cols-[auto_auto_minmax(0,1fr)_auto_auto] items-center gap-1 rounded-md text-[13px] text-text">
                      {dropTarget?.id === id && <span className={`pointer-events-none absolute inset-x-1 h-0.5 rounded bg-brand ${dropTarget.after ? 'bottom-0' : 'top-0'}`} />}
                      <button type="button" draggable aria-label={`调整${label}顺序；可用上下箭头移动`}
                        onKeyDown={(event) => {
                          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                          event.preventDefault()
                          moveBy(id, index, event.key === 'ArrowUp' ? -1 : 1)
                        }}
                        onDragStart={(event) => {
                          setDragged(id)
                          event.dataTransfer.effectAllowed = 'move'
                          event.dataTransfer.setData('text/plain', id)
                        }} onDragEnd={stopDragging} className={`${moveButtonClass} cursor-grab active:cursor-grabbing`}><GripVertical size={15} aria-hidden="true" /></button>
                      <span className="grid min-w-6 place-items-center rounded bg-surface-muted px-0.5 py-1 text-xs text-muted tabular-nums">{index + 1}</span>
                      <span className="break-words">{label}</span>
                      <button type="button" className={moveButtonClass} aria-label={`上移${label}`} aria-disabled={index === 0} onClick={() => moveBy(id, index, -1)}><ArrowUp size={15} aria-hidden="true" /></button>
                      <button type="button" className={moveButtonClass} aria-label={`下移${label}`} aria-disabled={index === exportFields.length - 1} onClick={() => moveBy(id, index, 1)}><ArrowDown size={15} aria-hidden="true" /></button>
                    </li>
                  })}
                  {!exportFields.length && <li className="p-3 text-sm text-muted">尚未选择导出字段</li>}
                </ol>
              </section>
            </div>}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border px-3 py-2.5 sm:px-5 sm:py-3">
          <div className="min-w-0 flex-1 basis-52 text-xs leading-5">
            <p role="status" className="font-medium text-text">已选 {exportFields.length} / {fields.length} 列</p>
            {phase === 'ready' && <p role="status" className={saveState === 'error' || loadError ? 'text-danger' : 'text-muted'}>{saveText}</p>}
            {exportFeedback && <p role={exportFeedback.error ? 'alert' : 'status'} className={exportFeedback.error ? 'text-danger' : 'text-brand'}>{exportFeedback.text}</p>}
          </div>
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {loadError && <UiButton onClick={() => setLoadKey((value) => value + 1)}>重试</UiButton>}
            {saveState === 'error' && <UiButton disabled={!exportFields.length} onClick={() => { void persist(exportFields) }}>重新保存</UiButton>}
            <UiButton onClick={dismiss}>取消</UiButton>
            <UiButton variant="primary" icon={FileOutput} disabled={busy || phase !== 'ready' || !exportIds.length || tooMany || !exportFields.length} onClick={run}>{busy ? '正在导出…' : singleRecord ? '导出本单' : `导出所选 ${exportIds.length} 条`}</UiButton>
          </div>
        </footer>
      </div>
    </dialog>,
    document.body,
  )
}
