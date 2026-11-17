import { StrictMode, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ProductionBulkQuantityDialog } from '../../web/src/ProductionBulkQuantityDialog'
import { ContractHistoryDialog } from '../../web/src/ContractHistoryDialog'
import { QuoteLinkField } from '../../web/src/QuoteLinkField'
import { FieldSelect } from '../../web/src/FieldSelect'
import { DataWorkspaceSelectField } from '../../web/src/DataWorkspaceSelectField'
import { ImageViewer } from '../../web/src/ImageViewer'
import { useNewQuoteDialogFocus } from '../../web/src/useNewQuoteDialogFocus'
import { ConfirmDialog } from '../../web/src/ConfirmDialog'
import { NewQuoteModal } from '../../web/src/NewQuoteModal'
import { ImagePreviewProvider } from '../../web/src/ImagePreview'
import '../../web/src/styles.css'

const params = new URLSearchParams(location.search)
const image = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="10" height="10"%3E%3Crect width="10" height="10" fill="green"/%3E%3C/svg%3E'

function NestedDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLElement>(null)
  const [child, setChild] = useState('')
  const [choice, setChoice] = useState('')
  const [links, setLinks] = useState<string[]>([])
  useNewQuoteDialogFocus(dialog, false, onClose)
  return <div className="ui-overlay fixed inset-0 z-40 grid place-items-center p-6">
    <section ref={dialog} role="dialog" aria-modal="true" aria-label="母弹窗" className="ui-dialog w-96 space-y-4 bg-white p-6">
      <button type="button" aria-label="关闭弹窗" onClick={onClose}>关闭母弹窗</button>
      <input aria-label="母弹窗文本" defaultValue="保留草稿" />
      <button type="button" onClick={() => setChild('contract')}>打开嵌套合同历史</button>
      <button type="button" onClick={() => setChild('image')}>打开图片</button>
      <button type="button" onClick={() => setChild('confirm')}>打开二次确认</button>
      <FieldSelect ariaLabel="普通下拉" options={['甲', '乙']} value={choice} onChange={setChoice} searchable />
      <DataWorkspaceSelectField column="数据下拉" options={['甲', '乙']} value={choice} onChange={setChoice} />
      <QuoteLinkField links={links} canEdit inputClass="h-10 w-full border" onChange={setLinks} />
      <button type="button" onClick={onClose}>母弹窗末项</button>
      <button type="button" style={{ display: 'none' }}>隐藏末项</button>
      {child === 'contract' && <ContractHistoryDialog recordId="fixture" recordLabel="合成合同" onClose={() => setChild('')} />}
      {child === 'image' && <ImageViewer images={[{ url: image, name: '合成图片' }]} index={0} onClose={() => setChild('')} zIndex={140} />}
      {child === 'confirm' && <ConfirmDialog title="二次确认" message="母弹窗输入应保留" onCancel={() => setChild('')} onConfirm={() => setChild('')} />}
    </section>
  </div>
}

function Harness() {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('12')
  const [needsMold, setNeedsMold] = useState<boolean | null>(null)
  const [confirmed, setConfirmed] = useState(0)
  const [cancelled, setCancelled] = useState(0)
  const [busy, setBusy] = useState(false)
  const [showTrigger, setShowTrigger] = useState(true)
  const [links, setLinks] = useState(Array.from({ length: Number(params.get('links') || '0') }, (_, i) => `https://example.invalid/link-${i + 1}`))
  const close = () => { setCancelled((n) => n + 1); setOpen(false) }
  const scenario = params.get('scenario')
  return <main className="space-y-4 p-8">
    <h1>真实弹窗组件 · 合成数据</h1>
    {showTrigger && <button type="button" onClick={() => setOpen(true)}>打开弹窗</button>}
    <button type="button" data-testid="toggle-busy" onClick={() => setBusy((current) => !current)}>切换忙碌</button>
    <button type="button" data-testid="remove-trigger" onClick={() => setShowTrigger(false)}>移除触发点</button>
    <output data-testid="confirmed">{confirmed}</output>
    <output data-testid="cancelled">{cancelled}</output>
    <output data-testid="link-count">{links.length}</output>
    {scenario === 'links' && <QuoteLinkField links={links} canEdit={params.get('readonly') !== '1'} disabled={busy} inputClass="h-10 w-72 border px-3" onChange={setLinks} />}
    {open && scenario === 'bulk' && <ProductionBulkQuantityDialog value={value} busy={busy} onChange={setValue} needsMold={needsMold} onNeedsMoldChange={setNeedsMold} onCancel={close} onConfirm={() => setConfirmed((n) => n + 1)} />}
    {open && scenario === 'contract' && <ContractHistoryDialog recordId="fixture" recordLabel="合成合同" onClose={close} />}
    {open && scenario === 'nested' && <NestedDialog onClose={close} />}
    {open && scenario === 'legacy-create' && <ImagePreviewProvider><NewQuoteModal onClose={close} onSubmit={async () => { setConfirmed((count) => count + 1); throw new Error('不应提交') }} /></ImagePreviewProvider>}
    <button type="button">背景操作</button>
  </main>
}

createRoot(document.getElementById('ui-dialog-root')!).render(<StrictMode><Harness /></StrictMode>)
