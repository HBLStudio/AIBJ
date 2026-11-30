import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Hash, X } from 'lucide-react'
import { isReferenceNumericField } from '../../shared/reference-field-types'
import { referenceColumnDisplayLabel } from '../../shared/reference-config'
import { DataWorkspaceCreateImageField } from './DataWorkspaceCreateImageField'
import { DataWorkspaceSelectField } from './DataWorkspaceSelectField'
import {
  planDataWorkspaceImageAdd,
  resolveCreateDialogImagePasteColumn,
  type DataWorkspaceImagePlanOk,
} from './dataWorkspaceImages'
import {
  dataWorkspaceCellKind,
  dataWorkspaceCreateColumns,
  draftMissingRequiredFields,
  draftNeedsMaterial,
  isCreateReadyToPersist,
  type DataWorkspaceImage,
} from './dataWorkspaceRecords'
import { readableApiError } from './errorMessages'
import { clipboardImageFiles, isEditablePasteTarget } from './quoteProductImages'
import type { ReferenceTableFilterField } from './ReferenceTableFilters'
import { PersonPicker } from './PersonBadge'
import { usePurchaserPeople } from './usePurchaserPeople'
import { UiButton } from './UiButton'
import { EXCHANGE_RATE_CATEGORY, EXCHANGE_RATE_MONTH_FIELD } from '../../shared/exchange-rate-workspace'
import { MonthField } from './MonthField'
import { ConfirmDialog } from './ConfirmDialog'
import { ImageViewer } from './ImageViewer'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'
import type { DataWorkspaceCreatePayload, DataWorkspaceCreateResult } from './dataWorkspaceCreate'
export type { DataWorkspaceCreatePayload } from './dataWorkspaceCreate'

function applyLocalImagePlan(
  current: DataWorkspaceImage[],
  plan: DataWorkspaceImagePlanOk,
  column: string,
  filesById: Map<string, File>,
): DataWorkspaceImage[] {
  const kept = current.filter((image) => image.id && plan.keepIds.includes(image.id))
  for (const image of current) {
    if (image.id && plan.keepIds.includes(image.id)) continue
    URL.revokeObjectURL(image.url)
    if (image.id) filesById.delete(image.id)
  }
  const next = [...kept]
  plan.files.forEach((file, index) => {
    const id = `local-${crypto.randomUUID()}`
    filesById.set(id, file)
    const item: DataWorkspaceImage = { id, label: column, name: file.name, url: URL.createObjectURL(file) }
    next.splice(Math.max(0, Math.min(plan.insertAt[index] ?? next.length, next.length)), 0, item)
  })
  return next
}

export function DataWorkspaceCreateDialog({
  category,
  columns,
  idField,
  filterFields,
  onClose,
  onCreate,
}: {
  category: string
  columns: string[]
  idField: string
  filterFields: Array<Pick<ReferenceTableFilterField, 'label' | 'type' | 'options'>>
  onClose: () => void
  onCreate: (payload: DataWorkspaceCreatePayload) => Promise<DataWorkspaceCreateResult>
}) {
  const titleId = 'data-workspace-create-title'
  const dialogRef = useRef<HTMLElement>(null)
  const nestedTriggerRef = useRef<HTMLElement | null>(null)
  const savingRef = useRef(false)
  const filesById = useRef(new Map<string, File>())
  const imagesRef = useRef<Record<string, DataWorkspaceImage[]>>({})
  const [values, setValues] = useState<Record<string, string>>({})
  const [images, setImages] = useState<Record<string, DataWorkspaceImage[]>>({})
  const [extraOptions, setExtraOptions] = useState<Record<string, string[]>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<DataWorkspaceCreateResult | null>(null)
  const [exitOpen, setExitOpen] = useState(false)
  const [preview, setPreview] = useState<{ images: DataWorkspaceImage[]; index: number } | null>(null)
  const { users: purchasers } = usePurchaserPeople(category)
  const fields = useMemo(() => dataWorkspaceCreateColumns(category, columns, idField), [category, columns, idField])
  const imageColumns = useMemo(
    () => fields.filter((column) => dataWorkspaceCellKind(category, column, idField, 'create', filterFields) === 'image'),
    [category, fields, filterFields, idField],
  )
  const editableImageColumns = useMemo(() => imageColumns.filter((column) => !result || result.failedUploads.some((failure) => failure.column === column)), [imageColumns, result])
  const pendingImageCount = editableImageColumns.reduce((count, column) => count + (images[column]?.length ?? 0), 0)
  const filledCount = Object.values(values).filter((value) => value.trim()).length
  const textLocked = saving || Boolean(result)
  const needsMaterial = draftNeedsMaterial(category, values)
  const hoveredImageColumn = useRef<string | null>(null)
  imagesRef.current = images

  const captureNestedTrigger = () => {
    nestedTriggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  const closeNestedDialog = () => {
    setPreview(null)
    setExitOpen(false)
    const trigger = nestedTriggerRef.current
    window.requestAnimationFrame(() => {
      if (dialogRef.current && !dialogRef.current.inert && trigger?.isConnected && !trigger.matches(':disabled')) trigger.focus({ preventScroll: true })
    })
  }
  const requestClose = () => {
    if (savingRef.current || preview || exitOpen) return
    if (pendingImageCount || (!result && filledCount)) {
      captureNestedTrigger()
      setExitOpen(true)
    }
    else onClose()
  }
  useNewQuoteDialogFocus(dialogRef, saving || Boolean(preview) || exitOpen, requestClose)

  useEffect(() => {
    const files = filesById.current
    return () => {
      for (const list of Object.values(imagesRef.current)) {
        for (const image of list) URL.revokeObjectURL(image.url)
      }
      files.clear()
    }
  }, [])

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (savingRef.current || preview || exitOpen) return
      const files = clipboardImageFiles(event.clipboardData)
      if (!files.length) return
      const hovered = hoveredImageColumn.current
      if (isEditablePasteTarget(event.target) && !hovered) return
      const column = resolveCreateDialogImagePasteColumn(hovered, editableImageColumns)
      if (!column) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const plan = planDataWorkspaceImageAdd(imagesRef.current[column] ?? [], files)
      if ('error' in plan) {
        setError(plan.error)
        return
      }
      setImages((current) => ({
        ...current,
        [column]: applyLocalImagePlan(current[column] ?? [], plan, column, filesById.current),
      }))
    }
    window.addEventListener('paste', onPaste, true)
    return () => window.removeEventListener('paste', onPaste, true)
  }, [editableImageColumns, preview, exitOpen])

  const setValue = (column: string, value: string) => {
    if (savingRef.current || result) return
    setValues((current) => ({ ...current, [column]: value }))
  }

  const setSelectValue = (column: string, value: string) => {
    setValue(column, value)
    if (!value.trim()) return
    setExtraOptions((current) => {
      const existing = current[column] ?? []
      if (existing.includes(value)) return current
      return { ...current, [column]: [...existing, value] }
    })
  }

  const selectOptions = (column: string) => {
    const field = filterFields.find((item) => item.label === column)
    const current = values[column]?.trim()
    return [...new Set([...(field?.options ?? []), ...(extraOptions[column] ?? []), ...(current ? [current] : [])])]
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (savingRef.current || preview || exitOpen) return
    const filesByColumn: Record<string, File[]> = {}
    let hasImages = false
    for (const [column, list] of Object.entries(images)) {
      if (!editableImageColumns.includes(column)) continue
      const files = list.map((image) => image.id ? filesById.current.get(image.id) : undefined).filter((file): file is File => Boolean(file))
      if (files.length) {
        filesByColumn[column] = files
        hasImages = true
      }
    }
    if (!result && !isCreateReadyToPersist(category, values, hasImages)) {
      const missing = draftMissingRequiredFields(category, values)
      setError(
        category === EXCHANGE_RATE_CATEGORY ? '请选择月份并至少填写一个币种的汇率。' : needsMaterial
          ? '请先填写金属材质，ID 会按材质自动生成。'
          : missing.includes('石头材质') || missing.includes('石头形状')
            ? '请填写石头材质和石头形状。'
            : '请至少填写一项后再保存。',
      )
      return
    }
    setError(null)
    savingRef.current = true
    setSaving(true)
    try {
      const next = await onCreate({ values, images: filesByColumn, createdRecord: result?.record })
      setResult(next)
      if (next.status === 'complete') onClose()
    } catch (reason) {
      setError(readableApiError(reason, result ? '图片未上传成功，请重试。' : '保存失败，请检查后重试。'))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return createPortal(
    <>
    <div
      className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) requestClose() }}
    >
      <section
        ref={dialogRef}
        inert={Boolean(preview) || exitOpen || undefined}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={titleId}
        className="ui-dialog flex max-h-[min(88vh,760px)] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl shadow-[#17352b]/20"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-[#edf1f2] px-5 py-4">
          <h2 id={titleId} className="text-base font-semibold text-[#2a3c45]">新增{category}记录</h2>
          <button type="button" aria-label="关闭弹窗" title="关闭" disabled={saving} onClick={requestClose} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5] disabled:opacity-50">
            <X size={17} />
          </button>
        </header>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void submit(event)}>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
            {result && <div role="status" className="rounded-md border border-border-strong bg-brand-surface px-3 py-2 text-sm text-brand">
              <p>记录「{result.record.businessId || result.record.values[idField] || result.record.id}」已保存到本地，文本已锁定。飞书同步状态请以列表为准。</p>
              <p className="mt-1">{pendingImageCount ? `还有 ${pendingImageCount} 张图片尚未确认上传成功，可在下方检查并重试；已成功列不会重复上传。` : '待上传图片已移除，可完成并关闭。'}</p>
            </div>}
            {category === EXCHANGE_RATE_CATEGORY ? <p className="text-xs text-muted">1 单位外币兑换的人民币金额；人民币固定为 1。已保存的月份与币种不可覆盖，填写空缺币种可补充该月汇率。</p> : <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-[#40525b]">{idField}</span>
              <div className="flex h-9 items-center rounded-md border border-[#edf1f2] bg-[#f8fafb] px-2.5 text-sm text-[#607078]">{result ? result.record.businessId || result.record.values[idField] || result.record.id : '保存后自动生成'}</div>
            </label>}
            {fields.map((column) => {
              const kind = dataWorkspaceCellKind(category, column, idField, 'create', filterFields)
              const numeric = kind === 'number' || isReferenceNumericField(column)
              const placeholder = column === '金属材质' && needsMaterial ? '必填，用于生成 ID' : undefined
              return (
                <div key={column}>
                  <div className="mb-1.5 text-sm font-medium text-[#40525b]">
                    {referenceColumnDisplayLabel(category, column)}
                    {column === '金属材质' && needsMaterial ? <span className="ml-1 text-[#a94a36]">*</span> : null}
                  </div>
                  {category === EXCHANGE_RATE_CATEGORY && column === EXCHANGE_RATE_MONTH_FIELD ? (
                    <MonthField label={column} value={values[column] ?? ''} disabled={textLocked} onChange={(value) => setValue(column, value)} />
                  ) : kind === 'image' ? (
                    <DataWorkspaceCreateImageField
                      column={column}
                      images={images[column] ?? []}
                      disabled={saving}
                      saved={Boolean(result) && !editableImageColumns.includes(column)}
                      onPreview={(items, index) => { captureNestedTrigger(); setPreview({ images: items, index }) }}
                      onPasteHover={(active) => {
                        if (active) hoveredImageColumn.current = column
                        else if (hoveredImageColumn.current === column) hoveredImageColumn.current = null
                      }}
                      onSave={(plan) => {
                        setImages((current) => ({
                          ...current,
                          [column]: applyLocalImagePlan(current[column] ?? [], plan, column, filesById.current),
                        }))
                      }}
                      onError={setError}
                    />
                  ) : kind === 'person' ? (
                    <PersonPicker
                      ariaLabel={column}
                      options={purchasers}
                      value={values[column] ?? ''}
                      onChange={(value) => setValue(column, value)}
                      emptyLabel={`请选择${column}`}
                      disabled={textLocked}
                      zIndex={200}
                    />
                  ) : kind === 'select' ? (
                    <DataWorkspaceSelectField
                      column={column}
                      value={values[column] ?? ''}
                      options={selectOptions(column)}
                      disabled={textLocked}
                      placeholder={placeholder}
                      onChange={(value) => setSelectValue(column, value)}
                    />
                  ) : numeric ? (
                    <div className="flex h-9 items-center overflow-hidden rounded-md border border-[#dce5e6] bg-white focus-within:border-[#087f68]">
                      <Hash size={14} className="ml-2.5 shrink-0 text-[#8aa19a]" aria-hidden="true" />
                      <input
                        aria-label={referenceColumnDisplayLabel(category, column)}
                        value={values[column] ?? ''}
                        autoComplete="off"
                        disabled={textLocked}
                        inputMode="decimal"
                        placeholder={placeholder}
                        onChange={(event) => setValue(column, event.target.value)}
                        className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-right text-sm tabular-nums text-[#2a3c45] outline-none disabled:opacity-50"
                      />
                    </div>
                  ) : (
                    <input
                      aria-label={referenceColumnDisplayLabel(category, column)}
                      value={values[column] ?? ''}
                      autoComplete="off"
                      disabled={textLocked}
                      placeholder={placeholder}
                      onChange={(event) => setValue(column, event.target.value)}
                      className="h-9 w-full rounded-md border border-[#dce5e6] bg-white px-2.5 text-sm text-[#2a3c45] outline-none focus:border-[#087f68] disabled:opacity-50"
                    />
                  )}
                  {result?.failedUploads.find((failure) => failure.column === column) && images[column]?.length > 0 && <p role="alert" className="mt-1 text-sm text-danger">
                    {column}上传失败：{result.failedUploads.find((failure) => failure.column === column)?.error}
                  </p>}
                </div>
              )
            })}
            {error && <p role="alert" className="text-sm text-[#a94a36]">{error}</p>}
          </div>
          <footer className="flex shrink-0 justify-end gap-2 border-t border-[#edf1f2] bg-[#fbfcfc] px-5 py-3">
            <UiButton type="button" disabled={saving} onClick={requestClose} variant="secondary" size="md">取消</UiButton>
            <UiButton type="submit" disabled={saving} variant="primary" size="md">
              {saving ? '保存中...' : result ? pendingImageCount ? '重试未上传图片' : '完成' : '保存'}
            </UiButton>
          </footer>
        </form>
      </section>
    </div>
    {preview && <ImageViewer images={preview.images} index={preview.index} zIndex={140} onClose={closeNestedDialog}
      onIndexChange={(index) => setPreview((current) => current ? { ...current, index } : null)} />}
    {exitOpen && <div onKeyDownCapture={(event) => {
      if (event.key !== 'Escape') return
      // Consume this layer's Escape before unmounting; the parent must not reopen it on the same event.
      event.preventDefault()
      event.stopPropagation()
      if (!event.nativeEvent.isComposing && !event.repeat) closeNestedDialog()
    }}><ConfirmDialog
      title="关闭新增记录"
      message={result
        ? `记录「${result.record.businessId || result.record.values[idField] || result.record.id}」已保存，关闭不会撤销。还有 ${pendingImageCount} 张图片尚未确认上传成功；关闭后不保留这些文件，需核对该记录并重新选择未保存的图片。`
        : `当前有 ${filledCount} 项未保存输入、${pendingImageCount} 张待上传图片。关闭后不保留本次草稿和文件，重新打开需要重新填写和选择。`}
      confirmLabel={result ? '放弃未上传图片并关闭' : '放弃并关闭'}
      cancelLabel="继续编辑"
      variant="warning"
      onConfirm={onClose}
      onCancel={closeNestedDialog}
    /></div>}
    </>,
    document.body,
  )
}
