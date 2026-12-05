import type { ImgHTMLAttributes } from 'react'
import { fallbackImageToOriginal, imageDisplayUrl, type ImageDisplaySize } from './imageDisplayUrl'

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet'> & {
  src: string
  size: ImageDisplaySize
}

export function DisplayImage({ src, size, alt = '', decoding = 'async', onError, ...props }: Props) {
  const display = imageDisplayUrl(src, size)
  return <img {...props} alt={alt} decoding={decoding} src={display} onError={(event) => {
    if (!fallbackImageToOriginal(event.currentTarget, src, display)) onError?.(event)
  }} />
}
