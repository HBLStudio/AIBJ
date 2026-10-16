import { createPortal } from 'react-dom'
import { GripVertical, ImageIcon } from 'lucide-react'
import type { ImportedProduct } from './quoteImport'

export function NewQuoteProductDragPreview({ product, index, x, y }: { product: ImportedProduct; index: number; x: number; y: number }) {
  const image = product.images[0]
  return createPortal(
    <div
      aria-hidden="true"
      data-product-drag-preview
      className="pointer-events-none fixed z-[70] flex h-[72px] w-[260px] max-w-[calc(100vw-24px)] items-center gap-3 overflow-hidden rounded-md border border-brand bg-surface px-3 shadow-panel"
      style={{ left: Math.max(12, Math.min(x + 16, window.innerWidth - 272)), top: Math.max(12, Math.min(y + 16, window.innerHeight - 84)) }}
    >
      <GripVertical size={16} className="shrink-0 text-brand" />
      <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded border border-border bg-surface-muted">
        {image ? <img src={image.url} alt="" className="size-full object-contain" /> : <ImageIcon size={20} className="text-muted" />}
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-ink">{[product.material, product.style].filter(Boolean).join(' · ') || `产品 ${index + 1}`}</p>
        <p className="mt-1 truncate text-xs text-muted">{product.sku || product.customer || image?.name || `产品 ${index + 1}`}</p>
      </div>
    </div>,
    document.body,
  )
}
