import { DetailImageGallery } from './DetailImageGallery'
import type { LaborDetail, LaborImageTab } from './laborTypes'
import { LABOR_IMAGE_TABS, laborImageTabEnabled, laborImageTabLabel, laborImagesFor } from './laborImageTabs'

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
                emptyLabel={laborImageTabLabel(tab.label, tabImages)}
                listLabel={tab.label}
                onSelect={onSelectImage}
              />
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-1" role="tablist" aria-label="工费图片分类">
        {tabs.map((tab) => {
          const tabImages = laborImagesFor(detail, tab.id)
          const enabled = laborImageTabEnabled(tabImages)
          const selected = imageTab === tab.id
          const label = laborImageTabLabel(tab.label, tabImages)
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              disabled={!enabled}
              onClick={() => { if (enabled) onSelectTab(tab.id) }}
              className={`h-8 rounded-md px-2.5 text-sm font-medium ${selected ? 'bg-[#eaf8f3] text-[#087f68]' : enabled ? 'text-[#607078] hover:bg-[#f4f7f6]' : 'cursor-not-allowed text-[#b7c3c7]'}`}
            >
              {label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
