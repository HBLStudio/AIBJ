import { Image } from 'lucide-react'
import { ProductionWpsImageAccess } from './ProductionWpsImageAccess'
import { useWpsOriginalImages } from './useWpsOriginalImages'

export function WpsImageSettings() {
  const state = useWpsOriginalImages()
  return <>
    <section aria-label="图片助手设置" className="flex items-center gap-3 rounded-card border border-border bg-surface px-4 py-4 sm:px-6">
      <div className="grid size-8 shrink-0 place-items-center rounded-control bg-brand-surface text-brand"><Image size={17} aria-hidden="true" /></div>
      <div className="min-w-0 flex-1"><h2 className="font-semibold text-ink-strong">图片助手</h2><p className="mt-1 text-xs leading-5 text-muted">WPS原图粘贴的安装、连接与本机设置。</p></div>
      <button type="button" onClick={state.open} className="shrink-0 rounded-control border border-border px-3 py-2 text-sm text-brand hover:bg-brand-surface">管理</button>
    </section>
    <ProductionWpsImageAccess state={state} />
  </>
}
