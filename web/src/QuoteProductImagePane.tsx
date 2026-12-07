import { useDetailErrorNotification } from './DetailErrorNotifications'
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Plus, Replace, Trash2 } from 'lucide-react'
import { requestJson } from './apiClient'
import { compressImageForUpload } from './compressImageForUpload'
import { ConfirmDialog } from './ConfirmDialog'
import { DetailImageGallery } from './DetailImageGallery'
import { DetailImageTabs } from './DetailImageTabs'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { useOperationCenter } from './OperationCenter'
import {
  clipboardImageFiles,
  isEditablePasteTarget,
  planQuoteImageAdd,
  planQuoteImageDelete,
  planQuoteImageReplace,
  buildQuoteImageForm,
  type QuoteProductImage,
} from './quoteProductImages'
import type { QuoteRow } from './quoteTypes'

type QuoteImageTab = 'product' | 'cad'

export function QuoteProductImagePane({
  quoteId,
  recordId,
  recordTitle,
  images,
  cadImages = [],
  index,
  canEdit,
  onSelect,
  onUpdated,
}: {
  quoteId: string
  recordId: string | null
  recordTitle: string
  images: QuoteProductImage[]
  cadImages?: QuoteRow['cadImages']
  index: number
  canEdit: boolean
  onSelect: (index: number) => void
  onUpdated: (quote: QuoteRow) => void
}) {
  const startOperation = useOperationCenter()
  const addInput = useRef<HTMLInputElement>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const notificationErrors = useDetailErrorNotification(error, '产品图片处理失败')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [imageTab, setImageTab] = useState<QuoteImageTab | null>(null)
  const [cadIndex, setCadIndex] = useState(0)
  const defaultTab = images.length || !cadImages.length ? 'product' : 'cad'
  const selectedTabAvailable = imageTab === 'product' ? Boolean(images.length || canEdit) : imageTab === 'cad' && cadImages.length > 0
  const activeTab = imageTab && selectedTabAvailable ? imageTab : defaultTab
  const showingCad = activeTab === 'cad'
  const canEditProduct = canEdit && !showingCad
  const canDelete = canEditProduct && images.length > 1
  const canReplace = canEditProduct && images.length > 0
  const hasImages = Boolean(images.length || cadImages.length)

  const selectTab = (tab: QuoteImageTab) => {
    if (tab === activeTab) return
    setImageTab(tab)
    setCadIndex(0)
  }

  const commit = (plan: { keepIds: string[]; files: File[]; insertAt: number[]; nextIndex: number; warning?: string | null }) => {
    if (saving) return
    setError(plan.warning ?? null)
    setSaving(true)
    startOperation({
      label: '保存产品图片',
      recordId,
      recordTitle,
      successMessage: '产品图片保存成功',
      stages: [{ id: 'submit', label: '提交请求' }, { id: 'save', label: '保存产品图片' }, { id: 'refresh', label: '刷新详情' }],
      execute: async ({ setStage }) => {
        try {
          setStage('save')
          const files = await Promise.all(plan.files.map((file) => compressImageForUpload(file)))
          const expectedCount = plan.keepIds.length + files.length
          const payload = await runMutationWithReadReconciliation(
            () => requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(quoteId)}/images`, { method: 'PUT', body: buildQuoteImageForm(plan.keepIds, files, plan.insertAt) }),
            () => requestJson<QuoteRow>(`/api/quotes/${encodeURIComponent(quoteId)}`),
            (current) => (current.images?.length ?? 0) === expectedCount,
          )
          setStage('refresh')
          onUpdated(payload)
          onSelect(Math.min(plan.nextIndex, Math.max(expectedCount - 1, 0)))
          return recordId
        } finally {
          setSaving(false)
        }
      },
    })
  }

  const addFiles = (files: File[]) => {
    void planQuoteImageAdd(images, files).then((plan) => {
      if ('error' in plan) {
        setError(plan.error)
        return
      }
      commit(plan)
    })
  }

  const handleAdd = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (canEditProduct && files.length) addFiles(files)
  }

  const handleReplace = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!canReplace || !file) return
    void planQuoteImageReplace(images, index, file).then((plan) => {
      if ('error' in plan) {
        setError(plan.error)
        return
      }
      commit(plan)
    })
  }

  const handleDelete = () => {
    setConfirmDelete(false)
    if (!canDelete) return
    const plan = planQuoteImageDelete(images, index)
    if ('error' in plan) {
      setError(plan.error)
      return
    }
    commit(plan)
  }

  useEffect(() => {
    if (!canEditProduct) return
    const onPaste = (event: ClipboardEvent) => {
      if (saving || isEditablePasteTarget(event.target)) return
      const files = clipboardImageFiles(event.clipboardData)
      if (!files.length) return
      event.preventDefault()
      addFiles(files)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })

  return (
    <div className={`flex min-w-0 flex-col ${hasImages ? 'min-h-[320px]' : 'min-h-0'}`}>
      <div className={`relative ${hasImages ? 'min-h-[280px] flex-1' : 'h-[220px]'}`}>
        <div className="absolute inset-0">
          <DetailImageGallery images={showingCad ? cadImages : images} index={showingCad ? cadIndex : index} emptyLabel="暂无产品图片" listLabel={showingCad ? 'CAD图' : '产品图片'} compactEmpty={!hasImages} onSelect={showingCad ? setCadIndex : onSelect} />
        </div>
      </div>
      <DetailImageTabs label="报价图片分类" tabs={[
        { id: 'product', label: '产品图', count: images.length, allowEmpty: canEdit },
        { id: 'cad', label: 'CAD图', count: cadImages.length },
      ]} selected={activeTab} onSelect={selectTab} />
      {canEdit && (
        <div className={`mt-2 flex flex-wrap items-center justify-between gap-2 ${showingCad ? 'invisible' : ''}`}>
          <p className="text-xs text-subtle">可粘贴图片 · 立即保存 · 至少保留一张</p>
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" aria-label="添加产品图片" disabled={saving || !canEditProduct} onClick={() => addInput.current?.click()} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-xs font-semibold text-brand hover:bg-brand-surface disabled:cursor-not-allowed disabled:opacity-50">
              <Plus size={14} />添加
            </button>
            <button type="button" aria-label="替换当前产品图片" disabled={saving || !canReplace} title={canReplace ? '替换当前图片' : '没有可替换的图片'} onClick={() => replaceInput.current?.click()} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-xs font-semibold text-brand hover:bg-brand-surface disabled:cursor-not-allowed disabled:opacity-50">
              <Replace size={14} />替换
            </button>
            <button type="button" aria-label="删除当前产品图片" disabled={saving || !canDelete} title={canDelete ? '删除当前图片' : '至少保留一张产品图片'} onClick={() => setConfirmDelete(true)} className="inline-flex h-8 items-center gap-1 rounded-md border border-[#f0c4ba] px-2.5 text-xs font-semibold text-danger hover:bg-danger-surface disabled:cursor-not-allowed disabled:opacity-50">
              <Trash2 size={14} />删除
            </button>
            <input ref={addInput} type="file" accept="image/*" multiple className="hidden" aria-label="添加产品图片文件" disabled={saving || !canEditProduct} onChange={handleAdd} />
            <input ref={replaceInput} type="file" accept="image/*" className="hidden" aria-label="替换当前产品图片文件" disabled={saving || !canReplace} onChange={handleReplace} />
          </div>
        </div>
      )}
      {!notificationErrors && error && <p className="mt-1 text-xs text-danger">{error}</p>}
      {confirmDelete && (
        <ConfirmDialog
          title="删除产品图片"
          message="确认删除当前产品图片吗？至少需要保留一张。"
          confirmLabel="删除"
          variant="danger"
          busy={saving}
          onConfirm={handleDelete}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </div>
  )
}
