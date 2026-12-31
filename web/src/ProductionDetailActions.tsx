import { useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import { ProductionBulkQuantityDialog } from './ProductionBulkQuantityDialog'
import { ProductionSupplierConfirmDialog } from './ProductionSupplierConfirmDialog'
import { isProductionPreSupplierDirectVoid, productionReturnLabels, productionWithdrawSupplierMessage } from './productionRowAction'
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
  onAction: (body: Record<string, unknown>, headers?: HeadersInit, files?: File[]) => Promise<boolean>
  onOpen: () => void
}) {
  const [dialog, setDialog] = useState<'remake' | 'return' | 'restore-remake' | 'return-media' | 'void' | 'confirm-void' | 'request-pause' | 'confirm-pause' | 'request-resume' | 'confirm-resume' | 'withdraw-submission' | 'bulk' | 'close-request' | 'direct-inbound' | null>(null)
  const [bulkQuantity, setBulkQuantity] = useState('')
  const [bulkNeedsMold, setBulkNeedsMold] = useState<boolean | null>(null)
  const [bulkNeedsProductImages, setBulkNeedsProductImages] = useState<boolean | null>(null)
  const isUnassigned = (detail.underlyingWorkflowStatus || detail.status) === '待指派跟单员'
  const directVoid = isProductionPreSupplierDirectVoid(detail)
  const needsProductImages = detail.needsProductImages !== false && productionPayloadBoolean(detail.payload, 'needsProductImages') !== false
  const canVoid = Boolean(detail.actions?.includes('void')) && !detail.complete && !detail.voided && !['待确认作废', '待确认暂停', '待确认启用', '已完成', '已作废', '已结单'].includes(detail.status)
  const canRequestPause = Boolean(detail.actions?.includes('request_pause'))
  const canConfirmPause = Boolean(detail.actions?.includes('confirm_pause'))
  const canRequestResume = Boolean(detail.actions?.includes('request_resume'))
  const canConfirmResume = Boolean(detail.actions?.includes('confirm_resume'))
  const canConfirmVoid = Boolean(detail.actions?.includes('confirm_void'))
  const canWithdrawSubmission = Boolean(detail.actions?.includes('withdraw_submission'))
  const canRequestClose = Boolean(detail.actions?.includes('request_close'))
  const pendingStateChange = detail.stateChanges?.find((item) => item.status === 'pending_confirm')
  const open = (next: typeof dialog) => { onOpen(); setDialog(next) }
  const close = () => { if (!locked) setDialog(null) }
  const confirm = async (body: Record<string, unknown>, headers?: HeadersInit, files?: File[]) => { if (await onAction(body, headers, files)) setDialog(null) }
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
    {action === 'submit_cad' && <UiButton variant="primary" title={ready.cad ? '提交已上传的CAD图' : '还需上传CAD图'} disabled={locked || !ready.cad} onClick={() => { void onAction({ action: 'submit_cad' }) }}>提交CAD图</UiButton>}
    {action === 'submit_sample_photos' && !needsProductImages && <UiButton variant="primary" disabled={locked} onClick={() => open('direct-inbound')}>直接入库发货（免产品影像）</UiButton>}
    {action === 'submit_sample_photos' && needsProductImages && mobileClient && <UiButton variant="primary" title={ready.samplePhoto ? '提交产品影像，视频可选' : '还需上传照片'} disabled={locked || !ready.samplePhoto} onClick={() => { void onAction({ action: 'submit_sample_photos' }, { 'x-aibj-mobile-production': '1' }) }}>提交产品影像</UiButton>}
    {action === 'submit_mold_photos' && mobileClient && <UiButton variant="primary" title={ready.moldPhoto ? '提交版种影像，视频可选' : '还需上传照片'} disabled={locked || !ready.moldPhoto} onClick={() => { void onAction({ action: 'submit_mold_photos' }, { 'x-aibj-mobile-production': '1' }) }}>提交版种影像</UiButton>}
    {action === 'confirm_remake' && detail.voided && <UiButton variant="warning" disabled={locked} onClick={() => open('restore-remake')}>恢复返工</UiButton>}
    {action === 'confirm_remake' && !detail.voided && <>
      <UiButton variant="warning" disabled={locked} title={needsProductImages ? '返工后可重新提交产品影像' : '返工后可由跟单直接入库'} onClick={() => { void onAction({ action: 'confirm_remake', remakeResult: '可以重新提供样品' }) }}>退回返工</UiButton>
      <UiButton variant="danger" disabled={locked} onClick={() => open('return')}>退货并终止</UiButton>
    </>}
    {canConfirmPause && <UiButton variant="warning" disabled={locked} onClick={() => open('confirm-pause')}>确认暂停生产</UiButton>}
    {canConfirmResume && <UiButton variant="primary" disabled={locked} onClick={() => open('confirm-resume')}>确认启用生产</UiButton>}
    {canConfirmVoid && <UiButton variant="danger" disabled={locked} onClick={() => open('confirm-void')}>确认作废</UiButton>}
    {canWithdrawSubmission && <UiButton variant="warning" disabled={locked} onClick={() => open('withdraw-submission')}>{productionReturnLabels.reconfirmSupplier}</UiButton>}
    {canRequestPause && <UiButton variant="warning" disabled={locked} onClick={() => open('request-pause')}>申请暂停生产</UiButton>}
    {canRequestResume && <UiButton variant="primary" disabled={locked} onClick={() => open('request-resume')}>申请启用生产</UiButton>}
    {canVoid && <UiButton variant={directVoid ? 'danger' : 'warning'} disabled={locked} onClick={() => open('void')}>{directVoid ? '直接作废' : '作废生产单'}</UiButton>}
    {canRequestClose && <UiButton variant="warning" disabled={locked} onClick={() => open('close-request')}>申请生产单结单</UiButton>}
    {dialog === 'request-pause' && canRequestPause && <ConfirmDialog
      title="暂停生产" confirmLabel="发起暂停生产"
      message={'提交后系统将自动通知跟单、报价、采购及老板，并立即锁定原生产流程推进。跟单人员线下联系供应商确认并上传确认截图后，生产单正式暂停。' + (hasUnsavedChanges ? '当前未保存的资料修改不会保存。' : '')}
      reasonRequired reasonLabel="暂停原因" busy={locked} error={error} variant="warning"
      onCancel={close} onConfirm={(reason) => { void confirm({ action: 'request_pause', reason }) }}
    />}
    {dialog === 'request-resume' && canRequestResume && <ConfirmDialog
      title="启用生产" confirmLabel="发起启用生产"
      message="提交后系统将自动通知跟单、报价、采购及老板。跟单人员线下联系供应商确认并上传确认截图后，生产单将恢复至暂停前的原生产环节。"
      reasonRequired={false} reasonLabel="启用说明（选填）" busy={locked} error={error} variant="primary"
      onCancel={close} onConfirm={(reason) => { void confirm(reason?.trim() ? { action: 'request_resume', reason } : { action: 'request_resume' }) }}
    />}
    {dialog === 'confirm-pause' && canConfirmPause && <ProductionSupplierConfirmDialog
      title="确认暂停生产" confirmLabel="上传截图并确认暂停" variant="warning"
      message="请先线下联系供应商确认已收到「暂停生产」通知，上传供应商确认收到信息的聊天截图后提交。提交后系统自动通知业务、报价、采购及老板。"
      requestReason={detail.pauseRequestNote || pendingStateChange?.requestReason}
      busy={locked} error={error} onCancel={close}
      onConfirm={(files, note) => confirm(note ? { action: 'confirm_pause', reason: note } : { action: 'confirm_pause' }, undefined, files)}
    />}
    {dialog === 'confirm-resume' && canConfirmResume && <ProductionSupplierConfirmDialog
      title="确认启用生产" confirmLabel="上传截图并确认启用" variant="primary"
      message="请先线下联系供应商确认已收到「启用生产」通知，上传供应商确认收到信息的聊天截图后提交。提交后系统自动通知业务、报价、采购及老板，生产单恢复原流程环节。"
      requestReason={detail.pauseRequestNote || pendingStateChange?.requestReason}
      busy={locked} error={error} onCancel={close}
      onConfirm={(files, note) => confirm(note ? { action: 'confirm_resume', reason: note } : { action: 'confirm_resume' }, undefined, files)}
    />}
    {dialog === 'void' && canVoid && <ConfirmDialog
      title={directVoid ? '直接作废' : '作废生产单'} confirmLabel={directVoid ? '直接作废' : '发起作废'}
      message={(directVoid ? (isUnassigned ? '尚未指派跟单员，确认后直接作废，原单将在「已作废」视图保留。无需填写原因或上传供应商确认截图。' : '尚未确认供应商，确认后直接作废，原单将在「已作废」视图保留，无需上传供应商确认截图。') : '提交后系统将自动通知跟单、报价、采购及老板。跟单人员线下联系供应商确认并上传确认截图提交后，生产单转入「已作废」。已产生的工费和合同记录保留。') + (hasUnsavedChanges ? '当前未保存的资料修改不会保存。' : '')}
      reasonRequired={!directVoid || !isUnassigned} reasonLabel="作废原因" busy={locked} error={error} variant={directVoid ? 'danger' : 'warning'}
      onCancel={close} onConfirm={(reason) => { void confirm(reason?.trim() ? { action: 'void', reason } : { action: 'void' }) }}
    />}
    {dialog === 'confirm-void' && canConfirmVoid && <ProductionSupplierConfirmDialog
      title="确认作废生产单" confirmLabel="上传截图并确认作废" variant="danger"
      message="请先线下联系供应商确认已收到「作废生产单」通知，上传供应商确认收到信息的聊天截图后提交。提交后系统自动通知业务、报价、采购及老板，生产单转入「已作废」，已产生的工费和合同记录保留。"
      requestReason={pendingStateChange?.requestReason}
      busy={locked} error={error} onCancel={close}
      onConfirm={(files, note) => confirm(note ? { action: 'confirm_void', reason: note } : { action: 'confirm_void' }, undefined, files)}
    />}
    {dialog === 'close-request' && canRequestClose && <ConfirmDialog
      title="申请结单" confirmLabel="提交申请" message={'提交后将通知生产结单审核人。审核通过前，生产流程保持当前环节不变；关联工费和合同资料不受影响。' + (detail.closeStatus === '已拒绝' ? '上次申请已被拒绝，本次可重新提交。' : '')}
      busy={locked} error={error} variant="warning" onCancel={close}
      onConfirm={() => { void confirm({ action: 'request_close' }) }}
    />}
    {dialog === 'withdraw-submission' && canWithdrawSubmission && <ConfirmDialog
      title={productionReturnLabels.reconfirmSupplier} confirmLabel="确认退回"
      message={productionWithdrawSupplierMessage + (hasUnsavedChanges ? '当前未保存的资料修改不会保存。' : '')}
      reasonRequired reasonLabel="退回原因" busy={locked} error={error} variant="warning" onCancel={close}
      onConfirm={(reason) => { void confirm({ action: 'withdraw_submission', reason }) }}
    />}
    {dialog === 'remake' && <ConfirmDialog
      title="重画" message="请填写重画原因后继续。" reasonRequired reasonLabel="原因"
      busy={locked} error={error} variant="warning" onCancel={close}
      onConfirm={(reason) => { void confirm({ action: 'confirm_cad', cadResult: '重画', reason }) }}
    />}
    {dialog === 'return' && <ConfirmDialog
      title="退货并终止" message="确认后本单转入「已退货」，原工费和合同记录保留。供应商还可以返工时，请选择「退回返工」。" confirmLabel="退货并终止"
      reasonRequired reasonLabel="退货原因" busy={locked} error={error} variant="danger" onCancel={close}
      onConfirm={(reason) => { void confirm({ action: 'confirm_remake', remakeResult: '确认退货', reason }) }}
    />}
    {dialog === 'restore-remake' && detail.voided && action === 'confirm_remake' && <ConfirmDialog
      title="恢复返工" confirmLabel="恢复返工" reasonRequired reasonLabel="恢复原因" busy={locked} error={error} variant="warning" onCancel={close}
      message={needsProductImages ? '原单回到「跟单提交产品影像」，返工完成后请用手机重新提交照片。原退货记录和已生成的工费、合同保留。' : '原单回到「跟单直接入库」，返工完成后由本单跟单员办理。原退货记录和已生成的工费、合同保留。'}
      onConfirm={(reason) => { void confirm({ action: 'confirm_remake', remakeResult: '恢复返工', reason }) }}
    />}
    {dialog === 'return-media' && <ConfirmDialog
      title="退回重交影像" message="退回后由本单跟单员重新上传产品影像，本轮影像清空，原提交保留在历史记录中。请填写退回原因。"
      confirmLabel="退回重交影像" reasonRequired reasonLabel="退回原因" busy={locked} error={error} variant="warning" onCancel={close}
      onConfirm={(reason) => { void confirm({ action: 'confirm_sample', sampleResult: '退回重交影像', reason }) }}
    />}
    {dialog === 'direct-inbound' && action === 'submit_sample_photos' && !needsProductImages && <ConfirmDialog
      title="确认直接入库发货（免产品影像）" confirmLabel="确认直接入库发货（免产品影像）"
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
