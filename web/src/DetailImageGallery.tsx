import type { KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, Eye, Gem } from 'lucide-react'
import { imageCountLabel, wrapImageIndex, type DetailImage } from './detailImageSet'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { DisplayImage } from './DisplayImage'

export function DetailImageGallery({
  images,
  index,
  active = true,
  emptyLabel = '',
  listLabel,
  compactEmpty = false,
  onSelect,
}: {
  images: DetailImage[]
  index: number
  active?: boolean
  emptyLabel?: string
  listLabel: string
  compactEmpty?: boolean
  onSelect: (index: number) => void
}) {
  const preview = useImagePreview()
  const count = images.length
  const currentIndex = wrapImageIndex(index, count)
  const hasMany = count > 1
  const loadedIndices = active && count
    ? [...new Set([currentIndex, wrapImageIndex(currentIndex + 1, count), wrapImageIndex(currentIndex - 1, count)])]
    : []

  const step = (delta: number) => {
    if (!hasMany) return
    onSelect(wrapImageIndex(currentIndex + delta, count))
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!active || !hasMany) return
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      step(-1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      step(1)
    }
  }

  return (
    <div
      role="region"
      aria-label={`${listLabel}预览`}
      tabIndex={active && count ? 0 : -1}
      onKeyDown={handleKeyDown}
      className={`group relative h-full w-full overflow-hidden rounded-md border border-border-subtle bg-brand-surface text-brand outline-none focus-visible:ring-2 focus-visible:ring-brand ${compactEmpty ? 'min-h-[220px]' : 'min-h-[280px]'}`}
    >
      {loadedIndices.map((imageIndex) => {
        const image = images[imageIndex]
        const selected = imageIndex === currentIndex
        return (
          <div
            key={`${image.id ?? image.url}:${imageIndex}`}
            aria-hidden={!selected}
            className={`absolute inset-0 ${selected ? '' : 'invisible pointer-events-none'}`}
          >
            <button
              type="button"
              tabIndex={active && selected ? 0 : -1}
              aria-label={`放大查看${image.name ?? listLabel}`}
              onClick={() => preview.open(images, imageIndex, { onIndexChange: onSelect })}
              {...bindImageHover(preview, image)}
              className="absolute inset-0 z-[1] cursor-zoom-in"
            >
              <DisplayImage
                src={image.url}
                size="detail"
                alt={active && selected ? (image.name ?? listLabel) : ''}
                fetchPriority={active && selected ? 'high' : 'low'}
                decoding="async"
                className="size-full object-contain"
              />
              {active && selected && (
                <span className="absolute inset-0 grid place-items-center bg-ink-strong/0 text-white opacity-0 transition group-hover:bg-ink-strong/25 group-hover:opacity-100">
                  <Eye size={28} />
                </span>
              )}
            </button>
          </div>
        )
      })}
      {!count && (
        <div className={`grid size-full place-items-center gap-2 px-3 text-center ${compactEmpty ? 'min-h-[220px]' : 'min-h-[280px]'}`}>
          <Gem size={36} />
          {emptyLabel ? <span className="text-sm font-medium">{emptyLabel}</span> : null}
        </div>
      )}
      {hasMany && active && (
        <>
          <button
            type="button"
            tabIndex={active ? 0 : -1}
            aria-label={`上一张${listLabel}`}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              step(-1)
            }}
            className="absolute left-2 top-1/2 z-[2] grid size-9 -translate-y-1/2 place-items-center rounded-md bg-ink-strong/70 text-white hover:bg-ink-strong"
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            tabIndex={active ? 0 : -1}
            aria-label={`下一张${listLabel}`}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              step(1)
            }}
            className="absolute right-2 top-1/2 z-[2] grid size-9 -translate-y-1/2 place-items-center rounded-md bg-ink-strong/70 text-white hover:bg-ink-strong"
          >
            <ChevronRight size={20} />
          </button>
          <span
            aria-live="polite"
            aria-label={`${listLabel} ${imageCountLabel(currentIndex, count)}`}
            className="pointer-events-none absolute right-2 top-2 z-[2] rounded-md bg-ink-strong/70 px-2 py-0.5 text-xs font-medium tabular-nums text-white"
          >
            {imageCountLabel(currentIndex, count)}
          </span>
        </>
      )}
    </div>
  )
}
