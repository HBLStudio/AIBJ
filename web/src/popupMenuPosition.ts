export type PopupAnchorRect = {
  left: number
  top: number
  bottom: number
}

export type PopupViewport = {
  width: number
  height: number
}

export type PopupMenuPosition = {
  left: number
  maxHeight: number
  placement: 'below' | 'above'
  top?: number
  bottom?: number
}

export function popupMenuPosition(
  rect: PopupAnchorRect,
  viewport: PopupViewport,
  options: {
    menuWidth: number
    preferredHeight?: number
    gap?: number
    margin?: number
  },
): PopupMenuPosition {
  const gap = options.gap ?? 4
  const margin = options.margin ?? 8
  const preferredHeight = options.preferredHeight ?? 280
  const left = Math.min(
    Math.max(margin, rect.left),
    Math.max(margin, viewport.width - options.menuWidth - margin),
  )
  const spaceBelow = viewport.height - rect.bottom - gap - margin
  const spaceAbove = rect.top - gap - margin
  const placeBelow = spaceBelow >= Math.min(preferredHeight, Math.max(spaceAbove, 0)) || spaceBelow >= spaceAbove
  const maxHeight = Math.min(preferredHeight, Math.max(0, placeBelow ? spaceBelow : spaceAbove))
  if (placeBelow) {
    return { left, top: rect.bottom + gap, maxHeight, placement: 'below' }
  }
  return { left, bottom: viewport.height - rect.top + gap, maxHeight, placement: 'above' }
}

export function popupMenuStyle(
  rect: PopupAnchorRect,
  menuWidth: number,
  preferredHeight?: number,
): PopupMenuPosition {
  return popupMenuPosition(
    rect,
    { width: window.innerWidth, height: window.innerHeight },
    { menuWidth, preferredHeight },
  )
}
