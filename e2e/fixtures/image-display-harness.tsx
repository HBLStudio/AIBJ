import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { DetailImageGallery } from '../../web/src/DetailImageGallery'
import { LaborDetailImagePane } from '../../web/src/LaborDetailImagePane'
import { ProductionDetailImagePane } from '../../web/src/ProductionDetailImagePane'
import { QuoteListProductThumb } from '../../web/src/QuoteListProductThumb'
import { ProductionListAttachments } from '../../web/src/ProductionListAttachments'
import { DataWorkspaceImageCell } from '../../web/src/DataWorkspaceImageCell'
import { ImagePreviewProvider } from '../../web/src/ImagePreview'
import { displayValue } from '../../web/src/laborWorkspacePresentation'
import { contractCell } from '../../web/src/ContractListCell'
import type { LaborDetail, LaborImageTab } from '../../web/src/laborTypes'
import type { ProductionDetail } from '../../web/src/productionWorkspaceTypes'
import type { QuoteRow } from '../../web/src/quoteTypes'
import '../../web/src/styles.css'

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'quote'
const noop = () => {}
function images(route: string, category: string, count = 8, version = 0) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${category}-${i}`, fileToken: `${category}-${i}`, name: `${category}${i + 1}.png`, label: category,
    url: `/api/${route}/images/${category}-${i}?scope=test&v=${version}`, contentType: 'image/png',
  }))
}

function Harness() {
  const [index, setIndex] = useState(0)
  const [tab, setTab] = useState<LaborImageTab>('product')
  const [productionTab, setProductionTab] = useState<'product' | 'cad' | 'sample'>('product')
  const [version, setVersion] = useState(0)
  const [renders, setRenders] = useState(0)
  const quoteImages = images('quotes/q1', '产品图')
  const product = images('labor-fee-confirmations/l1', '产品图')
  const detail = {
    productImages: product,
    packagingImages: images('labor-fee-confirmations/l1', '包装图'),
    logoImages: images('labor-fee-confirmations/l1', 'LOGO图'),
    cadImages: images('labor-fee-confirmations/l1', 'CAD图'),
    finalConfirmationImages: images('labor-fee-confirmations/l1', '最终确认图片', 2, version),
  } as unknown as LaborDetail
  const production = {
    productImages: images('production-workspace/p1', '产品图'),
    cadImages: images('production-workspace/p1', 'CAD图'),
    sampleImages: images('production-workspace/p1', '样品图'),
  } as unknown as ProductionDetail
  const quote = { item: '合成戒指', images: quoteImages, status: '报价审核' } as unknown as QuoteRow
  const fallbackName = params.get('originalFails') ? 'broken-original' : 'broken-preview'
  const fallbackUrl = `/api/quotes/q1/images/${version ? 'replacement' : fallbackName}?scope=test`
  return <ImagePreviewProvider><main className="space-y-4 p-6">
    <h1>图片分级与按需加载 · 合成资料</h1>
    <div className="flex gap-4">
      <button onClick={() => setRenders((value) => value + 1)}>重新渲染</button>
      <button onClick={() => setVersion((value) => value + 1)}>更新已保存图片</button>
      <output data-testid="render-count">{renders}</output>
      <output data-testid="image-index">{index}</output>
    </div>
    {scenario === 'quote' && <div className="relative h-[320px] max-w-xl">
      <DetailImageGallery images={quoteImages} index={index} listLabel="产品图" onSelect={setIndex} />
    </div>}
    {scenario === 'labor' && <div className="max-w-xl">
      <LaborDetailImagePane detail={detail} imageTab={tab} imageIndex={index}
        onSelectTab={(next) => { setTab(next); setIndex(0) }} onSelectImage={setIndex} showFinalConfirmationImages />
    </div>}
    {scenario === 'production' && <div className="max-w-xl">
      <ProductionDetailImagePane detail={production} imageTab={productionTab} imageIndex={index}
        onSelectTab={(next) => { setProductionTab(next); setIndex(0) }} onSelectImage={setIndex} />
    </div>}
    {scenario === 'lists' && <div className="space-y-4">
      <section data-testid="quote"><QuoteListProductThumb quote={quote} nowMs={0} /></section>
      <section data-testid="production" className="h-20 w-40"><ProductionListAttachments files={(production.productImages ?? []).slice(0, 2)} download={false} /></section>
      <section data-testid="labor">{displayValue('image', { image: product[0].url, sku: '合成工费', laborStatus: '' } as Parameters<typeof displayValue>[1])}</section>
      <section data-testid="contract">{contractCell('image', { image: images('supplier-contracts/c1', '产品图')[0].url, sku: '合成合同' } as Parameters<typeof contractCell>[1])}</section>
      <section data-testid="data"><DataWorkspaceImageCell column="图片" images={images('reference-records/stone/r1', '资料图', 1)} onSave={noop} onError={noop} readOnly /></section>
    </div>}
    {scenario === 'fallback' && <section data-testid="fallback">
      <DataWorkspaceImageCell column="图片" images={[{ id: 'saved', url: fallbackUrl, name: '已保存图片.png', label: '资料' }]} onSave={noop} onError={noop} readOnly />
    </section>}
  </main></ImagePreviewProvider>
}

createRoot(document.getElementById('image-display-root')!).render(<Harness />)
