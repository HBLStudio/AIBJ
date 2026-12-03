import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionListAttachments } from './ProductionListAttachments'
import type { ProductionAttachment } from './productionWorkspaceTypes'

export type ProductionFinalConfirmationInput = {
  images: ProductionAttachment[]
  files: File[]
  onFiles: (files: File[]) => void
  sourceSynced?: boolean
}

export function ProductionFinalConfirmationFields({ images, files, onFiles, busy, sourceSynced }: ProductionFinalConfirmationInput & { busy: boolean }) {
  return <section aria-label="最终确认图片" className="space-y-3 rounded-panel border border-border p-4">
    <h3 className="text-sm font-medium text-ink">最终确认图片 <span className="text-danger" aria-hidden="true">*</span></h3>
    <p className="text-sm leading-6 text-muted">{sourceSynced ? '自动同步CAD图，只读；请在「CAD图」中维护，保存后同步更新。确认供应商前须有图片。' : '必填，跟单须在确认供应商时或之前提交。已提前保存的图片可直接使用；本次选择的图片将在确认时先保存。'}</p>
    {images.some((image) => image.url) ? <ProductionListAttachments files={images} download={false} layout="thumbnails" /> : sourceSynced && <p className="rounded-control border border-dashed border-border bg-surface-muted px-3 py-4 text-sm text-muted">暂无最终确认图片，请先保存 CAD图。</p>}
    {!sourceSynced && <><ProductionTaskUpload label="上传最终确认图片" accept="image/*" files={files} disabled={busy} onAdd={(added) => onFiles([...files, ...added])} onRemove={(index) => onFiles(files.filter((_, position) => position !== index))} />
    <p className="text-xs leading-5 text-muted">仅支持图片，每单最多 10 张，本次新增图片合计不超过 1024MB。</p></>}
  </section>
}
