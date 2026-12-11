import { useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import { ProductionBulkQuantityDialog } from './ProductionBulkQuantityDialog'
import { UiButton } from './UiButton'
import { UiSplitButton } from './UiSplitButton'
import type { ProductionDetail } from './productionWorkspaceTypes'
import { productionPayloadBoolean } from '../../shared/production-payload-values'

export function ProductionDetailActions({ detail, action, locked, error, mobileClient, ready, hasUnsavedChanges, onAction, onOpen }: {
  detail: ProductionDetail
  action: string | null
  locked: boolean
  error: string | null
  mobileClient: boolean
  hasUnsavedChanges: boolean
  ready: { cad: boolean; samplePhoto: boolean; sampleVideo: boolean; moldPhoto: boolean; moldVideo: boolean }
  onAction: (body: Record<string, unknown>, headers?: HeadersInit) => Promise<boolean>
  onOpen: () => void
}) {
  const [dialog, setDialog] = useState<'remake' | 'return' | 'return-media' | 'void' | 'confirm-void' | 'withdraw-submission' | 'bulk' | 'close-request' | 'direct-inbound' | null>(null)
  const [bulkQuantity, setBulkQuantity] = useState('')
  const [bulkNeedsMold, setBulkNeedsMold] = useState<boolean | null>(null)
  const [bulkNeedsProductImages, setBulkNeedsProductImages] = useState<boolean | null>(null)
  const designVoid = detail.designSalesperson === true
  const directVoid = !designVoid && detail.status === '待指派跟单员'
  const needsProductImages = detail.needsProductImages !== false && productionPayloadBoolean(detail.payload, 'needsProductImages') !== false
  const canVoid = Boolean(detail.actions?.includes('void')) && !detail.complete && !detail.voided && !['待确认作废', '已完成', '已作废'].includes(detail.status)
  const canWithdrawSubmission = Boolean(detail.actions?.includes('withdraw_submission'))
  const canRequestClose = Boolean(detail.actions?.includes('request_close'))
  const open = (next: typeof dialog) => { onOpen(); setDialog(next) }
  const close = () => { if (!locked) setDialog(null) }
  const confirm = async (body: Record<string, unknown>, headers?: HeadersInit) => { if (await onAction(body, headers)) setDialog(null) }
  return <>
    {action === 'confirm_mold' && <UiButton variant="primary" disabled={locked} onClick={() => { void onAction({ action: 'confirm_mold' }) }}>确认版种影像</UiButton>}
    {action === 'confirm_cad' && <UiSplitButton
      variant="primary" label="可生产" menuAriaLabel="确认CAD图的其他处理" disabled={locked}
      onClick={() => { void onAction({ action: 'confirm_cad', cadResult: '可生产' }) }}
      items={[{ label: '退回重画', variant: 'warning', onSelect: () => open('remake') }]}
    />}
    {action === 'confirm_sample' && <div role="group" aria-label="样品确认操作" className="flex flex-wrap items-center justify-end gap-2">
      {detail.orderType === '大货'
        ? needsProductImages
          ? <UiSplitButton variant="primary" label="确认入库发货" menuAriaLabel="大货确认其他操作" disabled={locked}
            onClick={() => { void onAction({ action: 'confirm_sample', sampleResult: '入库发货' }) }}
            items={[{ label: '退回重交影像', variant: 'warning', onSelect: () => open('return-media') }]}
          />
          : <UiButton variant="primary" disabled={locked} onClick={() => { void onAction({ action: 'confirm_sample', sampleResult: '入库发货' }) }}>确认入库发货</UiButton>
        : <UiSplitButton variant="primary" label="确认入库发货" menuAriaLabel="样品确认其他操作" disabled={locked}
          onClick={() => { void onAction({ action: 'confirm_sample', sampleResult: '入库发货' }) }}
          items={[
            { label: '转做大货', onSelect: () => { setBulkQuantity(''); setBulkNeedsMold(null); setBulkNeedsProductImages(null); open('bulk') } },
            { label: '退回重做', variant: 'warning', onSelect: () => { void onAction({ action: 'confirm_sample', sampleResult: '重新做' }) } },
          ]}
        />}
    </div>}
    {action === 'submit_cad' && <UiButton variant="primary" title={ready.cad ? '提交已上传的CAD图' : '还需上传CAD图'} disabled={locked || !ready.cad} onClick={() => { void onAction({ action: 'submit_cad' }) }}>提交</UiButton>}
    {action === 'submit_sample_photos' && !needsProductImages && <UiButton variant="primary" disabled={locked} onClick={() => open('direct-inbound')}>直接入库</UiButton>}
    {action === 'submit_sample_photos' && needsProductImages && mobileClient && <UiButton variant="primary" title={ready.samplePhoto ? '提交产品影像，视频可选' : '还需上传照片'} disabled={locked || !ready.samplePhoto} onClick={() => { void onAction({ action: 'submit_sample_photos' }, { 'x-aibj-mobile-production': '1' }) }}>提交</UiButton>}
    {action === 'submit_mold_photos' && mobileClient && <UiButton variant="primary" title={ready.moldPhoto ? '提交版种影像，视频可选' : '还需上传照片'} disabled={locked || !ready.moldPhoto} onClick={() => { void onAction({ action: 'submit_mold_photos' }, { 'x-aibj-mobile-production': '1' }) }}>提交</UiButton>}
    {action === 'confirm_remake' && <>
      <UiButton variant="warning" disabled={locked} onClick={() => { void onAction({ action: 'confirm_remake', remakeResult: '可以重新提供样品' }) }}>同意重做</UiButton>
      <UiButton variant="danger" disabled={locked} onClick={() => open('return')}>确认退货</UiButton>
    </>}
    {action === 'confirm_void' && <UiButton variant="danger" disabled={locked} onClick={() => open('confirm-void')}>同意作废</UiButton>}
    {canWithdrawSubmission && <UiButton variant="warning" disabled={locked} onClick={() => open('withdraw-submission')}>撤回提交</UiButton>}
    {canVoid && <UiButton variant={directVoid ? 'danger' : 'warning'} disabled={locked} onClick={() => open('void')}>{designVoid || directVoid ? '直接作废' : '申请作废'}</UiButton>}
    {canRequestClose && <UiButton variant="warning" disabled={locked} onClick={() => open('close-request')}>申请结单</UiButton>}
    {dialog === 'void' && canVoid && <ConfirmDialog
      title={designVoid || directVoid ? '直接作废' : '申请作废'} confirmLabel={directVoid || designVoid ? '直接作废' : '提交申请'}
      message={(designVoid ? '确认后立即作废，无需跟单再次确认。原单资料、工费和合同记录保留。' : directVoid ? '当前为业务指派跟单步骤，确认后将直接作废并删除此生产单，无需填写原因，无需跟单员同意。' : '填写原因后提交给跟单员，同意后生产单才会作废。已产生的工费和合同记录保留。') + (hasUnsavedChanges ? '当前未保存的资料修改不会保存。' : '')}
      reasonRequired={!directVoid} reasonLabel="作废原因" busy={locked} error={error} variant={directVoid ? 'danger' : 'warning'}
      onCancel={close} onConfirm={(reason) => { void confirm(directVoid ? { action: 'void' } : { action: 'void', reason }) }}
    />}
    {dialog === 'confirm-void' && action === 'confirm_void' && <ConfirmDialog
      title="同意作废" confirmLabel="同意作废" message="同意后该生产单将作废并结束生产流程，已产生的工费和合同记录保留。"
      busy={locked} error={error} variant="danger" onCancel={close} onConfirm={() => { void confirm({ action: 'confirm_void' }) }}
    />}
    {dialog === 'close-request' && canRequestClose && <ConfirmDialog
      title="申请结单" confirmLabel="提交申请" message={'提交后将通知生产结单审核人。审核通过前，生产流程保持当前环节不变；关联工费和合同资料不受影响。' + (detail.closeStatus === '已拒绝' ? '上次申请已被拒绝，本次可重新提交。' : '')}
      busy={locked} error={error} variant="warning" onCancel={close}
      onConfirm={() => { void confirm({ action: 'request_close' }) }}
    />}
    {dialog === 'withdraw-submission' && canWithdrawSubmission && <ConfirmDialog
      title="撤回提交" confirmLabel="撤回到跟单确认"
      message={"仅工费尚未提交老板审核时可撤回，流程将回到「待确认供应商」。填写撤回理由后，跟单可重新确认供应商和报价员；原工费审核记录及数据保留。" + (hasUnsavedChanges ? '当前未保存的资料修改不会保存。' : '')}
      reasonRequired reasonLabel="撤回理由" busy={locked} error={error} variant="warning" onCancel={close}
      onConfirm={(reason) => { void confirm({ action: 'withdraw_submission', reason }) }}
    />}
    {dialog === 'remake' && <ConfirmDialog
      title="重画" message="请填写重画原因后继续。" reasonRequired reasonLabel="原因"
      busy={locked} error={error} variant="warning" onCancel={close}
      onConfirm={(reason) => { void confirm({ action: 'confirm_cad', cadResult: '重画', reason }) }}
    />}
    {dialog === 'return' && <ConfirmDialog
      title="确认退货" message="确认后该生产单将作废并结束流程，请填写退货原因。" confirmLabel="确认退货"
      reasonRequired reasonLabel="退货原因" busy={locked} error={error} variant="danger" onCancel={close}
      onConfirm={(reason) => { void confirm({ action: 'confirm_remake', remakeResult: '确认退货', reason }) }}
    />}
    {dialog === 'return-media' && <ConfirmDialog
      title="退回重交影像" message="退回后由本单跟单员重新上传产品影像，本轮影像清空，原提交保留在历史记录中。请填写退回原因。"
      confirmLabel="退回重交影像" reasonRequired reasonLabel="退回原因" busy={locked} error={error} variant="warning" onCancel={close}
      onConfirm={(reason) => { void confirm({ action: 'confirm_sample', sampleResult: '退回重交影像', reason }) }}
    />}
    {dialog === 'direct-inbound' && action === 'submit_sample_photos' && !needsProductImages && <ConfirmDialog
      title="确认直接入库" confirmLabel="确认直接入库"
      message="无需提交产品影像，将直接入库。确认提交后将直接入库发货并完成当前生产单，无需再经业务确认。"
      busy={locked} error={error} variant="primary" onCancel={close}
      onConfirm={() => { void confirm({ action: 'submit_sample_photos' }, mobileClient ? { 'x-aibj-mobile-production': '1' } : undefined) }}
    />}
    {dialog === 'bulk' && <ProductionBulkQuantityDialog
      value={bulkQuantity} busy={locked} error={error} onChange={setBulkQuantity} onCancel={close}
      needsMold={bulkNeedsMold} onNeedsMoldChange={setBulkNeedsMold}
      needsProductImages={bulkNeedsProductImages} onNeedsProductImagesChange={setBulkNeedsProductImages}
      onConfirm={() => { const quantity = Number(bulkQuantity); if (Number.isSafeInteger(quantity) && quantity > 0 && typeof bulkNeedsMold === 'boolean' && typeof bulkNeedsProductImages === 'boolean') void confirm({ action: 'confirm_sample', sampleResult: '确认做大货', orderQuantity: quantity, needsMold: bulkNeedsMold, needsProductImages: bulkNeedsProductImages }) }}
    />}
  </>
}
