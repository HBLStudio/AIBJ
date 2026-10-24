import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Hash, X } from 'lucide-react'
import { isReferenceNumericField } from '../../shared/reference-field-types'
import { DataWorkspaceImageField } from './DataWorkspaceImageField'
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
  firstWritableDraftColumn,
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

export type DataWorkspaceCreatePayload = {
  values: Record<string, string>
  images: Record<string, File[]>
}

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
  onCreate: (payload: DataWorkspaceCreatePayload) => Promise<void>
}) {
  const titleId = 'data-workspace-create-title'
  const filesById = useRef(new Map<string, File>())
  const imagesRef = useRef<Record<string, DataWorkspaceImage[]>>({})
  const [values, setValues] = useState<Record<string, string>>({})
  const [images, setImages] = useState<Record<string, DataWorkspaceImage[]>>({})
  const [extraOptions, setExtraOptions] = useState<Record<string, string[]>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const { users: purchasers } = usePurchaserPeople(category)
  const fields = useMemo(() => dataWorkspaceCreateColumns(category, columns, idField), [category, columns, idField])
  const imageColumns = useMemo(
    () => fields.filter((column) => dataWorkspaceCellKind(category, column, idField, 'create', filterFields) === 'image'),
    [category, fields, filterFields, idField],
  )
  const focusColumn = firstWritableDraftColumn(category, columns, idField)
  const needsMaterial = draftNeedsMaterial(category, values)
  const hoveredImageColumn = useRef<string | null>(null)
  imagesRef.current = images

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose, saving])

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
      if (saving) return
      const files = clipboardImageFiles(event.clipboardData)
      if (!files.length) return
      const hovered = hoveredImageColumn.current
      if (isEditablePasteTarget(event.target) && !hovered) return
      const column = resolveCreateDialogImagePasteColumn(hovered, imageColumns)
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
  }, [imageColumns, saving])

  const setValue = (column: string, value: string) => {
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
    if (saving) return
    const filesByColumn: Record<string, File[]> = {}
    let hasImages = false
    for (const [column, list] of Object.entries(images)) {
      const files = list.map((image) => image.id ? filesById.current.get(image.id) : undefined).filter((file): file is File => Boolean(file))
      if (files.length) {
        filesByColumn[column] = files
        hasImages = true
      }
    }
    if (!isCreateReadyToPersist(category, values, hasImages)) {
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
    setSaving(true)
    try {
      await onCreate({ values, images: filesByColumn })
    } catch (reason) {
      setError(readableApiError(reason, '保存失败，请检查后重试。'))
      setSaving(false)
    }
  }

  return createPortal(
    <div
      className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="ui-dialog flex max-h-[min(88vh,760px)] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl shadow-[#17352b]/20"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-[#edf1f2] px-5 py-4">
          <h2 id={titleId} className="text-base font-semibold text-[#2a3c45]">新增{category}记录</h2>
          <button type="button" aria-label="关闭" title="关闭" disabled={saving} onClick={onClose} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5] disabled:opacity-50">
            <X size={17} />
          </button>
        </header>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => void submit(event)}>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
            {category === EXCHANGE_RATE_CATEGORY ? <p className="text-xs text-muted">1 单位外币兑换的人民币金额；人民币固定为 1。已保存的月份与币种不可覆盖，填写空缺币种可补充该月汇率。</p> : <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-[#40525b]">{idField}</span>
              <div className="flex h-9 items-center rounded-md border border-[#edf1f2] bg-[#f8fafb] px-2.5 text-sm text-[#607078]">保存后自动生成</div>
            </label>}
            {fields.map((column) => {
              const kind = dataWorkspaceCellKind(category, column, idField, 'create', filterFields)
              const numeric = kind === 'number' || isReferenceNumericField(column)
              const placeholder = column === '金属材质' && needsMaterial ? '必填，用于生成 ID' : undefined
              return (
                <div key={column}>
                  <div className="mb-1.5 text-sm font-medium text-[#40525b]">
                    {column}
                    {column === '金属材质' && needsMaterial ? <span className="ml-1 text-[#a94a36]">*</span> : null}
                  </div>
                  {category === EXCHANGE_RATE_CATEGORY && column === EXCHANGE_RATE_MONTH_FIELD ? (
                    <MonthField label={column} value={values[column] ?? ''} autoFocus disabled={saving} onChange={(value) => setValue(column, value)} />
                  ) : kind === 'image' ? (
                    <DataWorkspaceImageField
                      column={column}
                      images={images[column] ?? []}
                      disabled={saving}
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
                      disabled={saving}
                      zIndex={200}
                    />
                  ) : kind === 'select' ? (
                    <DataWorkspaceSelectField
                      column={column}
                      value={values[column] ?? ''}
                      options={selectOptions(column)}
                      disabled={saving}
                      placeholder={placeholder}
                      autoFocus={column === focusColumn}
                      onChange={(value) => setSelectValue(column, value)}
                    />
                  ) : numeric ? (
                    <div className="flex h-9 items-center overflow-hidden rounded-md border border-[#dce5e6] bg-white focus-within:border-[#087f68]">
                      <Hash size={14} className="ml-2.5 shrink-0 text-[#8aa19a]" aria-hidden="true" />
                      <input
                        aria-label={column}
                        value={values[column] ?? ''}
                        autoFocus={column === focusColumn}
                        autoComplete="off"
                        disabled={saving}
                        inputMode="decimal"
                        placeholder={placeholder}
                        onChange={(event) => setValue(column, event.target.value)}
                        className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-right text-sm tabular-nums text-[#2a3c45] outline-none disabled:opacity-50"
                      />
                    </div>
                  ) : (
                    <input
                      aria-label={column}
                      value={values[column] ?? ''}
                      autoFocus={column === focusColumn}
                      autoComplete="off"
                      disabled={saving}
                      placeholder={placeholder}
                      onChange={(event) => setValue(column, event.target.value)}
                      className="h-9 w-full rounded-md border border-[#dce5e6] bg-white px-2.5 text-sm text-[#2a3c45] outline-none focus:border-[#087f68] disabled:opacity-50"
                    />
                  )}
                </div>
              )
            })}
            {error && <p role="alert" className="text-sm text-[#a94a36]">{error}</p>}
          </div>
          <footer className="flex shrink-0 justify-end gap-2 border-t border-[#edf1f2] bg-[#fbfcfc] px-5 py-3">
            <button type="button" disabled={saving} onClick={onClose} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-medium text-[#52645c] hover:bg-[#f4f7f6] disabled:opacity-50">取消</button>
            <UiButton type="submit" disabled={saving} variant="primary" size="md">
              {saving ? '保存中...' : '保存'}
            </UiButton>
          </footer>
        </form>
      </section>
    </div>,
    document.body,
  )
}
