import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { OperationCenterProvider } from '../web/src/OperationCenter'
import { DetailErrorNotifications } from '../web/src/DetailErrorNotifications'
import { QuoteSilverPriceField } from '../web/src/QuoteSilverPriceField'
import { QuoteOrderGridDialog } from '../web/src/QuoteOrderGridDialog'
import { ProductionManualDialog } from '../web/src/ProductionManualDialog'
import { ProductionCopyDialog } from '../web/src/ProductionCopyDialog'
import { ProductionListActionFields } from '../web/src/ProductionListActionFields'
import { OperationSettingsPage } from '../web/src/OperationSettingsPage'
import { UiButton } from '../web/src/UiButton'
import { ImagePreviewProvider } from '../web/src/ImagePreview'
import type { ProductionDetail } from '../web/src/productionWorkspaceTypes'
import { ControlsGallery } from './ui-controls-gallery'
import { DesignDevProductionOrderModal } from '../web/src/DesignDevProductionOrderModal'
import '../web/src/styles.css'

const roles = ['sales']
const params = new URLSearchParams(location.search)
const view = params.get('view') ?? 'states'

function Fixture() {
  const [open, setOpen] = useState(false)
  const [silver, setSilver] = useState('13')
  const [submitted, setSubmitted] = useState<unknown>(null)
  const field = <QuoteSilverPriceField value={silver} source="manual" activePrice="13" canEdit canManage
    inputClass="h-10 w-full rounded-md border border-border px-3" onChange={setSilver} />
  return <OperationCenterProvider><ImagePreviewProvider>
    <main className="p-5">
      {view === 'states' && <ControlsGallery />}
      {view === 'actions' && <output data-testid="submitted">{JSON.stringify(submitted)}</output>}
      {view === 'silver' && (params.get('scope') === 'detail' ? <DetailErrorNotifications>{field}</DetailErrorNotifications> : field)}
      {view === 'settings' && <OperationSettingsPage />}
      {view === 'cursors' && <><UiButton disabled>禁用按钮</UiButton><button className="cursor-grab">拖动按钮</button></>}
      {view === 'actions' && <ProductionListActionFields
        detail={{ orderType: '样品', payload: {} } as ProductionDetail}
        action={params.get('action') ?? 'confirm_cad'} busy={false} files={[]} onFiles={() => undefined}
        onPrepare={setSubmitted} onCancel={() => undefined} />}
      {['quote', 'production', 'copy', 'labor'].includes(view ?? '') && <UiButton onClick={() => setOpen(true)}>打开表格</UiButton>}
      {open && view === 'quote' && <QuoteOrderGridDialog onClose={() => setOpen(false)} onSubmit={async () => { throw new Error('不应提交') }} />}
      {open && view === 'production' && <ProductionManualDialog currentUnionId="controls-user" onClose={() => setOpen(false)} onCreated={() => setOpen(false)} />}
      {open && view === 'copy' && <ProductionCopyDialog id="controls-copy" roles={roles} unionId="controls-user" onClose={() => setOpen(false)} onCreated={() => setOpen(false)} />}
      {open && view === 'labor' && <DesignDevProductionOrderModal allowedOrigins={['quoter']} roleCodes={['quoter']} onClose={() => setOpen(false)} onCreated={() => setOpen(false)} />}
    </main>
  </ImagePreviewProvider></OperationCenterProvider>
}

createRoot(document.getElementById('root')!).render(<Fixture />)
