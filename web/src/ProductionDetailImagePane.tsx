import { ProductionAttachmentGallery } from './ProductionAttachmentGallery'
import {
  PRODUCTION_IMAGE_TABS,
  productionImageTabEnabled,
  productionImageTabLabel,
  productionImagesFor,
  type ProductionImageTab,
} from './productionImageTabs'
import type { ProductionDetail } from './productionWorkspaceTypes'

export function ProductionDetailImagePane({
  detail,
  imageTab,
  imageIndex,
  enableCad = false,
  enableSample = false,
  sampleLabel,
  onSelectTab,
  onSelectImage,
}: {
  detail: ProductionDetail
  imageTab: ProductionImageTab
  imageIndex: number
  enableCad?: boolean
  enableSample?: boolean
  sampleLabel?: string
  onSelectTab: (tab: ProductionImageTab) => void
  onSelectImage: (index: number) => void
}) {
  const images = productionImagesFor(detail, imageTab)
  const imageLabel = imageTab === 'sample' ? sampleLabel ?? '样品图' : PRODUCTION_IMAGE_TABS.find((tab) => tab.id === imageTab)?.label ?? '产品图'
  return (
    <div className="flex min-h-[320px] flex-col">
      <div className="flex min-h-[280px] flex-1 flex-col">
        {images.length > 0 ? (
          <ProductionAttachmentGallery
            images={images}
            index={Math.min(imageIndex, Math.max(images.length - 1, 0))}
            label={imageLabel}
            onSelect={onSelectImage}
          />
        ) : (
          <ProductionAttachmentGallery
            images={[]}
            index={0}
            label={productionImageTabLabel(imageLabel, images)}
            onSelect={onSelectImage}
          />
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-1" role="tablist" aria-label="生产图片分类">
        {PRODUCTION_IMAGE_TABS.map((tab) => {
          const tabImages = productionImagesFor(detail, tab.id)
          const allowEmpty = tab.id === 'cad' ? enableCad : tab.id === 'sample' ? enableSample : true
          const enabled = productionImageTabEnabled(tab.id, tabImages, allowEmpty)
          const selected = imageTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              disabled={!enabled}
              onClick={() => { if (enabled) onSelectTab(tab.id) }}
              className={`h-8 rounded-control px-2.5 text-sm font-medium ${selected ? 'bg-brand-surface text-brand' : enabled ? 'text-muted hover:bg-surface-muted' : 'cursor-not-allowed text-subtle'}`}
            >
              {productionImageTabLabel(tab.id === 'sample' ? sampleLabel ?? tab.label : tab.label, tabImages)}
            </button>
          )
        })}
      </div>
    </div>
  )
}
