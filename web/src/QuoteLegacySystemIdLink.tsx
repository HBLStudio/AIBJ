import type { MouseEvent } from 'react'

export function QuoteLegacySystemIdLink({ id, url }: { id?: string | null; url?: string | null }) {
  const text = id?.trim() ?? ''
  const href = url?.trim() ?? ''
  if (!text) return <span className="block truncate text-center text-[#607078]">—</span>
  if (!href) return <span className="block truncate text-center" title={text}>{text}</span>
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`打开旧系统报价 ${text}`}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => event.stopPropagation()}
      onDoubleClick={(event: MouseEvent<HTMLAnchorElement>) => event.stopPropagation()}
      className="inline-block max-w-full truncate font-medium text-[#087f68] hover:underline"
    >
      {text}
    </a>
  )
}
