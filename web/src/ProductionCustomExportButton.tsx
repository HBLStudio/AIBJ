import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileOutput, GripVertical } from 'lucide-react'
import {
  MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS,
  PRODUCTION_CUSTOM_EXPORT_PATH,
  PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH,
  arrangeProductionCustomExportFields,
  initialProductionCustomExportFields,
  moveProductionCustomExportField,
  normalizeProductionCustomExportFields,
  productionCustomExportLabel,
  sameProductionCustomExportFields,
} from '../../shared/production-custom-export'
import { requestBlob, requestJson } from './apiClient'
import { downloadBlob } from './downloadFile'
import { readableApiError } from './errorMessages'
import { useOperationCenter } from './OperationCenter'
import { UiButton } from './UiButton'
import type { ProductionExportListOrder } from '../../shared/production-export-order'

type Access = { canSeeSupplier: boolean; canSeeConfirmedLaborFee: boolean }

export function ProductionCustomExportButton({
  ready, selectedIds, visibleFieldIds, canSeeSupplier, canSeeConfirmedLaborFee, listOrder,
}: {
  ready: boolean
  selectedIds: Set<string>
  visibleFieldIds: string[]
  canSeeSupplier: boolean
  canSeeConfirmedLaborFee: boolean
  listOrder: ProductionExportListOrder
}) {
  const [open, setOpen] = useState(false)
  const [exportIds, setExportIds] = useState<string[]>([])
  return <>
    <UiButton icon={FileOutput} disabled={!ready} title={ready ? '选择字段后导出所选生产单，字段和顺序按账号保存' : '列表加载完成后可以自定义导出'} onClick={() => { setExportIds([...selectedIds]); setOpen(true) }}>自定义导出</UiButton>
    {open && <ProductionCustomExportDialog exportIds={exportIds} visibleFieldIds={visibleFieldIds} canSeeSupplier={canSeeSupplier} canSeeConfirmedLaborFee={canSeeConfirmedLaborFee} listOrder={listOrder} onClose={() => setOpen(false)} />}
  </>
}

function ProductionCustomExportDialog({
  exportIds, visibleFieldIds, canSeeSupplier, canSeeConfirmedLaborFee, listOrder, onClose,
}: {
  exportIds: string[]
  visibleFieldIds: string[]
  canSeeSupplier: boolean
  canSeeConfirmedLaborFee: boolean
  listOrder: ProductionExportListOrder
  onClose: () => void
}) {
  const startOperation = useOperationCenter()
  const dialogRef = useRef<HTMLDivElement>(null)
  const accessRef = useRef<Access>({ canSeeSupplier, canSeeConfirmedLaborFee })
  const visibleRef = useRef(visibleFieldIds)
  accessRef.current = { canSeeSupplier, canSeeConfirmedLaborFee }
  visibleRef.current = visibleFieldIds
  const [loadKey, setLoadKey] = useState(0)
  const [phase, setPhase] = useState<'loading' | 'ready'>('loading')
  const [loadError, setLoadError] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')
  const [origin, setOrigin] = useState<'saved' | 'snapshot' | 'unsaved'>('saved')
  const [order, setOrder] = useState<string[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [dragged, setDragged] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const canPersist = useRef(false)
  const lastSaved = useRef<string[] | null>(null)
  const chain = useRef(Promise.resolve())

  const persist = (fields: string[]) => {
    const request = [...fields]
    chain.current = chain.current.then(async () => {
      setSaveState('saving')
      try {
        await requestJson(PRODUCTION_CUSTOM_EXPORT_PREFERENCE_PATH, {
          method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fields: request }),
        })
        lastSaved.current = request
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
        const arranged = arrangeProductionCustomExportFields(fields, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
        canPersist.current = true
        setOrder(arranged.order)
        setSelected(arranged.selected)
        setOrigin(stored.length ? 'saved' : 'snapshot')
        setPhase('ready')
        if (stored.length) { lastSaved.current = arranged.selected; setSaveState('saved') }
        else await persist(arranged.selected)
      } catch (error) {
        if (!active || controller.signal.aborted) return
        const fields = initialProductionCustomExportFields(visibleRef.current, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
        const arranged = arrangeProductionCustomExportFields(fields, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
        canPersist.current = false
        lastSaved.current = null
        setOrder(arranged.order)
        setSelected(arranged.selected)
        setOrigin('unsaved')
        setLoadError(readableApiError(error, '暂时无法读取已保存的导出字段。本次按当前列表导出，不会覆盖账号里的配置。'))
        setPhase('ready')
      }
    })()
    return () => { active = false; controller.abort() }
  }, [loadKey])

  useEffect(() => {
    dialogRef.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const commit = (nextOrder: string[], nextSelected: string[]) => {
    setOrder(nextOrder)
    setSelected(nextSelected)
    if (!canPersist.current || (lastSaved.current && sameProductionCustomExportFields(lastSaved.current, nextSelected))) return
    void persist(nextSelected)
  }
  const move = (source: string, target: string, placeAfter: boolean) => {
    const nextOrder = moveProductionCustomExportField(order, source, target, placeAfter)
    commit(nextOrder, nextOrder.filter((id) => selected.includes(id)))
  }
  const toggle = (id: string) => {
    if (selected.includes(id)) {
      if (selected.length === 1) return
      commit(order, selected.filter((item) => item !== id))
      return
    }
    commit(order, order.filter((item) => item === id || selected.includes(item)))
  }
  const useCurrentView = () => {
    const access = accessRef.current
    const fields = initialProductionCustomExportFields(visibleRef.current, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
    const arranged = arrangeProductionCustomExportFields(fields, access.canSeeSupplier, access.canSeeConfirmedLaborFee)
    commit(arranged.order, arranged.selected)
    setOrigin('snapshot')
  }
  const tooMany = exportIds.length > MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS
  const exportFields = order.filter((id) => selected.includes(id))
  const firstUnselected = order.findIndex((id) => !selected.includes(id))
  const run = () => {
    if (busy || phase !== 'ready' || !exportIds.length || tooMany || !exportFields.length) return
    const ids = [...exportIds]
    const fields = [...exportFields]
    setBusy(true)
    startOperation({
      label: `自定义导出生产单（${ids.length} 条）`, recordIds: ids,
      links: [{ href: `/production-orders/${encodeURIComponent(ids[0]!)}`, label: '查看生产单' }],
      successMessage: '生产单自定义导出完成', successDetail: 'Excel 文件已生成并开始下载。',
      execute: async ({ setStage }) => {
        try {
          setStage('process')
          const result = await requestBlob(PRODUCTION_CUSTOM_EXPORT_PATH, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds: ids, fields, listOrder }),
          })
          downloadBlob(result.blob, result.fileName || '生产单自定义导出.xlsx')
          setStage('finish')
          return ids[0]
        } finally { setBusy(false) }
      },
    })
  }
  const saveText = saveState === 'saving' ? '正在保存到当前账号…' : saveState === 'error' ? saveError : origin === 'unsaved' ? loadError : origin === 'snapshot' ? '已按当前列表的字段和顺序保存。之后只在这里修改。' : '使用当前账号已保存的字段和顺序。列表改动不会改变它。'

  return createPortal(
    <div className="fixed inset-0 z-[80] grid place-items-center bg-[#17352b]/35 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="自定义导出" className="ui-dialog flex max-h-[min(760px,calc(100vh-32px))] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-xl outline-none">
        <header className="border-b border-[#edf1f2] px-5 py-4">
          <h2 className="text-lg font-semibold text-[#1f3038]">自定义导出</h2>
          <p className="mt-1 text-sm leading-6 text-[#607078]">勾选要导出的字段，拖拽或用上下箭头调整顺序。图片嵌入对应列，其他附件保留文件名；图片未能导出时会在单元格中注明。配置只保存在当前账号。</p>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
          {phase === 'loading' ? <p className="px-2 py-6 text-sm text-[#607078]">正在读取导出字段…</p> : <ul aria-label="导出字段" className="space-y-1">
            {order.map((id, index) => {
              const checked = selected.includes(id)
              const label = productionCustomExportLabel(id)
              const target = dropTarget?.id === id
              return <li key={id} data-export-field={id} data-export-selected={checked ? 'true' : 'false'}>
                {index === firstUnselected && <p className="px-2 pb-1 pt-2 text-xs font-medium text-[#809098]">未导出字段</p>}
                <div
                  onDragOver={(event) => { if (!dragged || dragged === id) return; event.preventDefault(); const bounds = event.currentTarget.getBoundingClientRect(); setDropTarget({ id, after: event.clientY > bounds.top + bounds.height / 2 }) }}
                  onDrop={(event) => { event.preventDefault(); if (dragged && dragged !== id) move(dragged, id, dropTarget?.after ?? false); setDragged(null); setDropTarget(null) }}
                  className={`relative flex h-10 items-center gap-2 rounded-md px-2 ${checked ? 'text-[#40525b] hover:bg-[#f5f9f7]' : 'text-[#607078] hover:bg-[#fafafa]'}`}
                >
                  {target && <span className={`pointer-events-none absolute ${dropTarget?.after ? '-bottom-px' : '-top-px'} left-2 right-2 z-10 h-0.5 rounded bg-[#087f68]`} />}
                  <button type="button" draggable aria-label={`调整${label}顺序；可用上下箭头移动`} onKeyDown={(event) => { if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return; const neighbor = order[index + (event.key === 'ArrowUp' ? -1 : 1)]; if (!neighbor) return; event.preventDefault(); move(id, neighbor, event.key === 'ArrowDown') }} onDragStart={(event) => { setDragged(id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', id) }} onDragEnd={() => { setDragged(null); setDropTarget(null) }} className="grid size-7 shrink-0 cursor-grab place-items-center rounded text-[#8aa19a] hover:bg-[#eaf5f1] active:cursor-grabbing"><GripVertical size={16} /></button>
                  <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4 accent-[#087f68]" checked={checked} disabled={checked && selected.length === 1} aria-label={`导出${label}`} onChange={() => toggle(id)} />
                    <span className="truncate">{label}</span>
                  </label>
                </div>
              </li>
            })}
          </ul>}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf1f2] px-5 py-4">
          <p role="status" className={`max-w-[16rem] text-xs leading-5 ${saveState === 'error' || origin === 'unsaved' ? 'text-danger' : 'text-[#607078]'}`}>{phase === 'loading' ? '正在读取当前账号的导出配置…' : saveText}</p>
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {loadError && <UiButton onClick={() => setLoadKey((value) => value + 1)}>重试</UiButton>}
            {saveState === 'error' && <UiButton onClick={() => { void persist(exportFields) }}>重新保存</UiButton>}
            <UiButton disabled={!canPersist.current || phase !== 'ready'} onClick={useCurrentView}>使用当前列表字段</UiButton>
            <UiButton onClick={onClose}>取消</UiButton>
            <UiButton variant="primary" disabled={busy || phase !== 'ready' || !exportIds.length || tooMany || !exportFields.length} title={tooMany ? `一次最多导出 ${MAX_PRODUCTION_CUSTOM_EXPORT_RECORDS} 条` : exportIds.length ? '按上面的字段和顺序导出 Excel' : '请先选择生产单'} onClick={run}>{busy ? '正在导出…' : `导出所选 ${exportIds.length} 条`}</UiButton>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  )
}
