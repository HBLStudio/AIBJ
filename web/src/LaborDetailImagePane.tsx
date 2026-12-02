import { DetailImageGallery } from './DetailImageGallery'
import { DetailImageTabs } from './DetailImageTabs'
import { detailImageTabLabel } from './detailImageSet'
import type { LaborDetail, LaborImageTab } from './laborTypes'
import { LABOR_IMAGE_TABS, laborImagesFor } from './laborImageTabs'

export function LaborDetailImagePane({
  detail,
  imageTab,
  imageIndex,
  onSelectTab,
  onSelectImage,
  showFinalConfirmationImages = false,
}: {
  detail: LaborDetail
  imageTab: LaborImageTab
  imageIndex: number
  onSelectTab: (tab: LaborImageTab) => void
  onSelectImage: (index: number) => void
  showFinalConfirmationImages?: boolean
}) {
  const tabs = showFinalConfirmationImages ? LABOR_IMAGE_TABS : LABOR_IMAGE_TABS.filter((tab) => tab.id !== 'finalConfirmation')
  return (
    <div className="flex min-h-[320px] flex-col">
      <div className="relative min-h-[280px] flex-1">
        {tabs.filter((tab) => tab.id === imageTab).map((tab) => {
          const tabImages = laborImagesFor(detail, tab.id)
          const selected = imageTab === tab.id
          return (
            <div
              key={tab.id}
              aria-hidden={!selected}
              className={`absolute inset-0 ${selected ? '' : 'invisible pointer-events-none'}`}
            >
              <DetailImageGallery
                images={tabImages}
                index={selected ? imageIndex : 0}
                active={selected}
                emptyLabel={detailImageTabLabel(tab.label, tabImages.length)}
                listLabel={tab.label}
                onSelect={onSelectImage}
              />
            </div>
          )
        })}
      </div>
      <DetailImageTabs label="工费图片分类" tabs={tabs.map((tab) => ({ ...tab, count: laborImagesFor(detail, tab.id).length }))} selected={imageTab} onSelect={onSelectTab} />
    </div>
  )
}
