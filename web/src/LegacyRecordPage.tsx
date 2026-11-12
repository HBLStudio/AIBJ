import { useEffect, useState } from 'react'
import { legacyRecordViewSchema, type LegacyRecordView, type LegacyValue } from '../../shared/legacy-record-view'
import { readResponseBytesWithLimit } from './apiClient'
import { LegacyRecordImage } from './LegacyRecordImage'

function Values({ fields }: { fields: LegacyValue[] }) {
  return <dl className="grid grid-cols-1 gap-3 md:grid-cols-2">
    {fields.map((field, index) => <div key={`${field.label}-${index}`} className={`${field.children || (field.value?.length ?? 0) > 100 ? 'md:col-span-2 ' : ''}min-w-0 rounded-md border border-[#dce5e6] bg-white p-4`}>
      <dt className="mb-2 text-sm font-medium text-[#607078]">{field.label}</dt>
      <dd className="whitespace-pre-wrap break-words text-sm leading-6 text-[#243b42]">
        {field.children ? <Values fields={field.children} /> : field.value?.trim() ? field.value : '—'}
      </dd>
    </div>)}
  </dl>
}

export default function LegacyRecordPage() {
  const match = window.location.pathname.match(/^\/legacy-record\/(quote|labor)\/(rec[a-zA-Z0-9]{1,197})$/)
  const [data, setData] = useState<LegacyRecordView | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<LegacyRecordView['images'][number] | null>(null)
  const kind = match?.[1]
  const recordId = match?.[2]
  const apiPath = `/api/legacy-records/${kind}/${recordId}`

  useEffect(() => {
    if (!kind || !recordId) { setError('旧记录地址无效。'); setLoading(false); return }
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 25_000)
    let disposed = false
    setLoading(true)
    void (async () => {
      try {
        const response = await fetch(apiPath, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
        const bytes = await readResponseBytesWithLimit(response, 8 * 1024 * 1024)
        const payload = JSON.parse(new TextDecoder().decode(bytes))
        if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : '旧资料暂时无法读取，请重试。')
        const parsed = legacyRecordViewSchema.parse(payload)
        if (parsed.kind !== kind || parsed.recordId !== recordId) throw new Error('返回资料与当前旧记录不一致，请重新打开。')
        if (!disposed) { setData(parsed); setError('') }
      } catch (cause) {
        if (!disposed) {
          setData(null); setPreview(null)
          setError(cause instanceof Error && !['AbortError', 'ZodError', 'SyntaxError'].includes(cause.name)
            ? cause.message : '旧资料读取超时或返回异常，请重试。')
        }
      } finally { clearTimeout(timer); if (!disposed) setLoading(false) }
    })()
    return () => { disposed = true; controller.abort(); clearTimeout(timer) }
  }, [apiPath, kind, recordId, attempt])

  useEffect(() => {
    const recheck = () => setAttempt((value) => value + 1)
    const onVisible = () => { if (document.visibilityState === 'visible') recheck() }
    const timer = window.setInterval(recheck, 30_000)
    window.addEventListener('focus', recheck)
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(timer); window.removeEventListener('focus', recheck); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  useEffect(() => {
    if (!preview) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPreview(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [preview])

  const imageUrl = (token: string) => `${apiPath}/images/${encodeURIComponent(token)}?view=${attempt}`
  return <main className="min-h-screen bg-[#f7f9f8] p-4 text-[#243b42] sm:p-6">
    <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-lg font-semibold">{kind === 'labor' ? '历史工费资料' : '历史报价资料'}</h1>
        <p className="mt-1 break-all text-sm text-[#607078]">{recordId ?? '地址无效'} · 只读查看</p></div>
      <button type="button" className="rounded-md border border-[#b6c7c7] bg-white px-4 py-2 text-sm disabled:opacity-50" disabled={loading} onClick={() => setAttempt((value) => value + 1)}>重新读取</button>
    </header>
    {loading && !data && <p role="status" className="py-8 text-sm">正在读取旧系统资料…</p>}
    {error && <div role="alert" className="mb-4 rounded-md border border-[#e7bcb5] bg-[#fff5f2] p-4 text-sm leading-6">{error}</div>}
    {data && <>
      <p className="mb-4 text-sm leading-6 text-[#607078]">以下资料来自旧系统，沿用当前账号的查看权限。</p>
      {data.images.length > 0 && <section aria-label="历史图片" className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {data.images.map((image, index) => <figure key={`${image.label}-${image.fileToken}-${index}`} className="min-w-0 rounded-md border border-[#dce5e6] bg-white p-3">
          <LegacyRecordImage src={imageUrl(image.fileToken)} name={image.name} className="h-40 w-full object-contain" open={() => setPreview(image)} label={`查看${image.label}：${image.name}`} />
          <figcaption className="mt-2 break-words text-sm">{image.label}</figcaption>
        </figure>)}
      </section>}
      <Values fields={data.fields} />
      {data.fields.length === 0 && <p className="py-8 text-sm">旧系统没有可显示的历史资料。</p>}
    </>}
    {preview && <div role="presentation" className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4" onClick={() => setPreview(null)}>
      <section role="dialog" aria-modal="true" aria-label={preview.name} className="flex max-h-full w-full max-w-6xl flex-col rounded-md bg-white p-3" onClick={(event) => event.stopPropagation()}>
        <button autoFocus type="button" className="mb-2 self-end rounded-md border px-4 py-2 text-sm" onClick={() => setPreview(null)}>关闭图片</button>
        <LegacyRecordImage src={imageUrl(preview.fileToken)} name={preview.name} className="min-h-0 w-full object-contain" />
      </section>
    </div>}
  </main>
}
