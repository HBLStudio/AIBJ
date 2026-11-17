import type { ImgHTMLAttributes } from 'react'
import { fallbackImageToOriginal, imageDisplayUrl, type ImageDisplaySize } from './imageDisplayUrl'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> & {
  src: string
  size: ImageDisplaySize
}

export function DisplayImage({ src, size, onError, ...props }: Props) {
  const display = imageDisplayUrl(src, size)
  return <img {...props} src={display} onError={(event) => {
    if (!fallbackImageToOriginal(event.currentTarget, src, display)) onError?.(event)
  }} />
}
