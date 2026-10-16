export const IMAGE_HOVER_PREVIEW_SIZE = 320
export const IMAGE_HOVER_PREVIEW_GAP = 12
export const IMAGE_HOVER_PREVIEW_MARGIN = 8
export const IMAGE_HOVER_PREVIEW_MAX_ANCHOR = 240

export type ImageHoverAnchor = {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

export type ImageHoverViewport = {
  width: number
  height: number
}

export function shouldShowImageHoverPreview(anchor: { width: number; height: number }) {
  return Math.min(anchor.width, anchor.height) < IMAGE_HOVER_PREVIEW_MAX_ANCHOR
}

export function positionImageHoverPreview(
  anchor: ImageHoverAnchor,
  viewport: ImageHoverViewport,
  size = IMAGE_HOVER_PREVIEW_SIZE,
) {
  const gap = IMAGE_HOVER_PREVIEW_GAP
  const margin = IMAGE_HOVER_PREVIEW_MARGIN
  const spaceRight = viewport.width - anchor.right - gap - margin
  const spaceLeft = anchor.left - gap - margin
  const placeRight = spaceRight >= size || spaceRight >= spaceLeft
  const unclampedLeft = placeRight ? anchor.right + gap : anchor.left - size - gap
  const left = Math.min(
    Math.max(margin, unclampedLeft),
    Math.max(margin, viewport.width - size - margin),
  )
  const unclampedTop = anchor.top + (anchor.height - size) / 2
  const top = Math.min(
    Math.max(margin, unclampedTop),
    Math.max(margin, viewport.height - size - margin),
  )
  return {
    left,
    top,
    placement: placeRight ? 'right' as const : 'left' as const,
  }
}
