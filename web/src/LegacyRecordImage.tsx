import { useState } from 'react'

export function LegacyRecordImage({ src, name, className, open, label }: { src: string; name: string; className: string; open?: () => void; label?: string }) {
  const [failedSource, setFailedSource] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  return failedSource === src
    ? <div role="alert" className="grid min-h-40 place-items-center gap-2 p-3 text-sm text-[#9b3b32]">
      <p>图片读取失败，请核对登录和权限后重试。</p>
      <button type="button" className="rounded-md border px-3 py-1" onClick={(event) => { event.stopPropagation(); setRetry((value) => value + 1); setFailedSource(null) }}>重试图片</button>
    </div>
    : open
      ? <button type="button" aria-label={label} className="block w-full" onClick={open}><img src={`${src}&retry=${retry}`} alt={name} className={className} onError={() => setFailedSource(src)} /></button>
      : <img src={`${src}&retry=${retry}`} alt={name} className={className} onError={() => setFailedSource(src)} />
}
