import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IMAGE_HOVER_PREVIEW_SIZE, positionImageHoverPreview, shouldShowImageHoverPreview } from './imageHoverPreview'
import { ImageViewer } from './ImageViewer'
import { normalizePreviewImages, type PreviewImage } from './imagePreviewNormalize'

export type { PreviewImage }
export { normalizePreviewImages }

export type OpenPreviewOptions = {
  onIndexChange?: (index: number) => void
}

type PreviewSession = {
  images: PreviewImage[]
  index: number
  onIndexChange?: (index: number) => void
}

type HoverSession = {
  url: string
  name?: string
  left: number
  top: number
}

export type ImagePreviewApi = {
  open: (images: PreviewImage | PreviewImage[] | null | undefined, index?: number, options?: OpenPreviewOptions) => void
  close: () => void
  showHover: (image: PreviewImage, anchor: DOMRect) => void
  hideHover: () => void
}

const ImagePreviewContext = createContext<ImagePreviewApi | null>(null)

function canUseHoverPreview() {
  return typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
}

function ImageHoverOverlay({ url, left, top, zIndex }: HoverSession & { zIndex?: number }) {
  return createPortal(
    <div
      data-image-hover-preview
      aria-hidden="true"
      className="pointer-events-none fixed z-[76] overflow-hidden rounded-2xl border border-[#dce5e6] bg-white p-3 shadow-[0_18px_40px_rgba(31,48,56,0.18)]"
      style={{ left, top, width: IMAGE_HOVER_PREVIEW_SIZE, height: IMAGE_HOVER_PREVIEW_SIZE, zIndex }}
    >
      <img src={url} alt="" className="size-full object-contain" />
    </div>,
    document.body,
  )
}

export function ImagePreviewProvider({ children, hoverZIndex, viewerZIndex }: { children: ReactNode; hoverZIndex?: number; viewerZIndex?: number }) {
  const parent = useContext(ImagePreviewContext)
  const hideParentHover = parent?.hideHover
  useEffect(() => { hideParentHover?.() }, [hideParentHover])
  const [session, setSession] = useState<PreviewSession | null>(null)
  const [hover, setHover] = useState<HoverSession | null>(null)
  const sessionRef = useRef(session)
  sessionRef.current = session
  const close = useCallback(() => setSession(null), [])
  const hideHover = useCallback(() => setHover(null), [])
  const showHover = useCallback((image: PreviewImage, anchor: DOMRect) => {
    if (sessionRef.current || !image.url || !canUseHoverPreview() || !shouldShowImageHoverPreview(anchor)) {
      setHover(null)
      return
    }
    const next = positionImageHoverPreview(anchor, { width: window.innerWidth, height: window.innerHeight })
    setHover({ url: image.url, name: image.name, left: next.left, top: next.top })
  }, [])
  const open = useCallback((images: PreviewImage | PreviewImage[] | null | undefined, index = 0, options?: OpenPreviewOptions) => {
    const list = normalizePreviewImages(images)
    if (!list.length) return
    const nextIndex = Math.min(Math.max(index, 0), list.length - 1)
    setHover(null)
    setSession({ images: list, index: nextIndex, onIndexChange: options?.onIndexChange })
  }, [])
  const handleIndexChange = useCallback((index: number) => {
    setSession((current) => current ? { ...current, index } : current)
    sessionRef.current?.onIndexChange?.(index)
  }, [])
  useEffect(() => {
    if (!hover) return
    const hide = () => setHover(null)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('resize', hide)
    return () => {
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('resize', hide)
    }
  }, [hover])
  const value = useMemo(() => ({ open, close, showHover, hideHover }), [open, close, showHover, hideHover])
  return (
    <ImagePreviewContext.Provider value={value}>
      {children}
      {hover ? <ImageHoverOverlay {...hover} zIndex={hoverZIndex} /> : null}
      {session ? (
        <ImageViewer
          images={session.images}
          index={session.index}
          onClose={close}
          zIndex={viewerZIndex}
          onIndexChange={session.images.length > 1 ? handleIndexChange : undefined}
        />
      ) : null}
    </ImagePreviewContext.Provider>
  )
}

export function useImagePreview() {
  const context = useContext(ImagePreviewContext)
  if (!context) throw new Error('useImagePreview must be used within ImagePreviewProvider')
  return context
}

export function bindImageHover(
  preview: Pick<ImagePreviewApi, 'showHover' | 'hideHover'>,
  image: PreviewImage | null | undefined,
) {
  if (!image?.url) return {}
  return {
    onMouseEnter: (event: MouseEvent<HTMLElement>) => {
      preview.showHover(image, event.currentTarget.getBoundingClientRect())
    },
    onMouseLeave: () => preview.hideHover(),
  }
}
