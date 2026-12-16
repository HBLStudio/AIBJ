import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Columns2, X } from 'lucide-react'
import { ImagePreviewProvider } from './ImagePreview'
import { isProductionGalleryImage, ProductionAttachmentGallery } from './ProductionAttachmentGallery'
import { productionImagesFor } from './productionImageTabs'
import type { ProductionAttachment, ProductionDetail } from './productionWorkspaceTypes'
import { UiButton } from './UiButton'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'

function ComparisonPane({ label, images }: { label: string; images: ProductionAttachment[] }) {
  const [index, setIndex] = useState(0)
  return <section className="flex min-h-0 min-w-0 flex-col gap-2">
    <h3 className="text-sm font-semibold text-ink">{label}</h3>
    <ProductionAttachmentGallery label={label} images={images} index={Math.min(index, images.length - 1)} onSelect={setIndex} />
  </section>
}

function CompareDialog({ products, drawings, onClose }: { products: ProductionAttachment[]; drawings: ProductionAttachment[]; onClose: () => void }) {
  const dialogRef = useRef<HTMLElement>(null)
  useNewQuoteDialogFocus(dialogRef, false, onClose)
  return createPortal(<div className="ui-overlay fixed inset-0 z-[60] grid place-items-center bg-black/50 p-3" onClick={event => event.stopPropagation()}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-label="产品图与CAD图对比" className="flex max-h-[94dvh] w-full max-w-[1680px] flex-col rounded-panel bg-surface shadow-xl">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-2">
        <h2 className="font-semibold text-ink">图片对比</h2>
        <UiButton size="sm" data-dialog-initial-focus aria-label="关闭图片对比" onClick={onClose}><X size={16} /></UiButton>
      </header>
      <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto p-4 sm:grid-cols-2">
        <ImagePreviewProvider hoverZIndex={65} viewerZIndex={70}>
          <ComparisonPane label="产品图" images={products} />
          <ComparisonPane label="CAD图" images={drawings} />
        </ImagePreviewProvider>
      </div>
    </section>
  </div>, document.body)
}

export function ProductionImageCompare({ detail, host }: { detail: ProductionDetail; host: HTMLElement }) {
  const [open, setOpen] = useState(false)
  const pictures = (kind: 'product' | 'cad') => productionImagesFor(detail, kind).filter(file => file.url && isProductionGalleryImage(file))
  const products = pictures('product')
  const drawings = pictures('cad')
  if (!products.length || !drawings.length) return null
  return createPortal(<>
    <UiButton size="sm" icon={Columns2} onClick={() => setOpen(true)}>图片对比</UiButton>
    {open && <CompareDialog products={products} drawings={drawings} onClose={() => setOpen(false)} />}
  </>, host)
}
