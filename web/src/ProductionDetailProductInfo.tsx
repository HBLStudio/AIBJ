import type { ReactNode } from 'react'
import { ClampedTextarea } from './ClampedTextarea'
import { formatBeijingDateTime } from './dateTime'
import { PersonBadge } from './PersonBadge'
import { ProductionDetailImagePane } from './ProductionDetailImagePane'
import type { ProductionImageTab } from './productionImageTabs'
import { productionPayloadText, type ProductionDetail, type ProductionPerson } from './productionWorkspaceTypes'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1.5 block text-sm font-medium text-[#40525b]">{label}</span>{children}</label>
}

function ReadValue({ value }: { value: string | null | undefined }) {
  return <div className="flex min-h-10 items-center rounded-control bg-surface-muted px-3 text-sm text-ink">{value?.trim() ? value : '—'}</div>
}

function EditValue({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  return (
    <input
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className={`h-10 w-full rounded-control border border-border px-3 text-sm text-ink outline-none ${disabled ? 'bg-surface-muted' : 'bg-surface focus:border-[#79b8a7] focus:ring-2 focus:ring-[#d9f1e8]'}`}
    />
  )
}

function PersonField({ label, person }: { label: string; person?: ProductionPerson | null }) {
  return (
    <Field label={label}>
      {person?.name || person?.unionId
        ? <PersonBadge person={{ unionId: person.unionId, name: person.name || person.unionId }} />
        : <span className="text-sm text-[#607078]">未分配</span>}
    </Field>
  )
}

export function ProductionDetailProductInfo({
  detail,
  imageTab,
  imageIndex,
  enableCad,
  enableSample,
  sku,
  productionRequirements,
  followerSku,
  followerRequirements,
  canSalesAct,
  canFollowAct,
  hideRestricted,
  busy,
  actions,
  onSelectTab,
  onSelectImage,
  onSkuChange,
  onProductionRequirementsChange,
  onFollowerSkuChange,
  onFollowerRequirementsChange,
}: {
  detail: ProductionDetail
  imageTab: ProductionImageTab
  imageIndex: number
  enableCad?: boolean
  enableSample?: boolean
  sku: string
  productionRequirements: string
  followerSku: string
  followerRequirements: string
  canSalesAct: boolean
  canFollowAct: boolean
  hideRestricted: boolean
  busy: boolean
  actions?: ReactNode
  onSelectTab: (tab: ProductionImageTab) => void
  onSelectImage: (index: number) => void
  onSkuChange: (value: string) => void
  onProductionRequirementsChange: (value: string) => void
  onFollowerSkuChange: (value: string) => void
  onFollowerRequirementsChange: (value: string) => void
}) {
  const locked = busy || detail.voided
  const cadStamp = detail.cadConfirmedAt ? ` · ${formatBeijingDateTime(detail.cadConfirmedAt)}` : ''
  const sampleStamp = detail.sampleConfirmedAt ? ` · ${formatBeijingDateTime(detail.sampleConfirmedAt)}` : ''
  const supplier = productionPayloadText(detail.payload, 'supplier')
  const showCadResult = Boolean(detail.cadResult)
  const showSampleFields = Boolean(detail.sampleResult || detail.sampleReturnedAt || detail.status.includes('样品'))

  return (
    <section id="production-product-info" aria-label="生产资料" className="rounded-panel border border-border bg-surface p-4 shadow-panel" style={{ scrollMarginTop: '88px' }}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[#edf1f2] pb-3">
        <h2 className="shrink-0 text-sm font-semibold text-ink">产品信息</h2>
        {actions ? <div data-workspace-action-bar aria-label="操作" className="flex flex-wrap items-center justify-end gap-2">{actions}</div> : null}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <ProductionDetailImagePane
          detail={detail}
          imageTab={imageTab}
          imageIndex={imageIndex}
          enableCad={enableCad}
          enableSample={enableSample}
          onSelectTab={onSelectTab}
          onSelectImage={onSelectImage}
        />
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-[#40525b]">生产要求（业务填写）</span>
            <ClampedTextarea
              value={productionRequirements}
              readOnly={!canSalesAct || locked}
              placeholder={canSalesAct ? '填写生产要求' : '暂无生产要求'}
              onChange={canSalesAct ? onProductionRequirementsChange : undefined}
            />
          </label>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="SKU（业务提供）">
              {canSalesAct
                ? <EditValue label="SKU（业务提供）" value={sku} disabled={locked} onChange={onSkuChange} />
                : <ReadValue value={detail.sku} />}
            </Field>
            <Field label="SKU（跟单提供）">
              {canFollowAct
                ? <EditValue label="SKU（跟单提供）" value={followerSku} disabled={locked} onChange={onFollowerSkuChange} />
                : <ReadValue value={followerSku} />}
            </Field>
          </div>
          {(canFollowAct || followerRequirements) && (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-[#40525b]">生产要求（跟单填写）</span>
              <ClampedTextarea
                value={followerRequirements}
                readOnly={!canFollowAct || locked}
                placeholder={canFollowAct ? '填写跟单生产要求' : '暂无跟单生产要求'}
                onChange={canFollowAct ? onFollowerRequirementsChange : undefined}
              />
            </label>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="订单类型"><ReadValue value={detail.orderType} /></Field>
            <Field label="状态"><ReadValue value={detail.status} /></Field>
          </div>
          {(showCadResult || showSampleFields || supplier) && (
            <div className="grid gap-3 md:grid-cols-2">
              {showCadResult && <Field label="CAD 结果"><ReadValue value={`${detail.cadResult}${cadStamp}`} /></Field>}
              {showSampleFields && !hideRestricted && <Field label="样品结果"><ReadValue value={`${detail.sampleResult || '—'}${sampleStamp}`} /></Field>}
              {showSampleFields && <Field label="样品寄回"><ReadValue value={detail.sampleReturnedAt ? formatBeijingDateTime(detail.sampleReturnedAt) : '—'} /></Field>}
              <Field label="供应商"><ReadValue value={supplier} /></Field>
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {showSampleFields && !hideRestricted && <Field label="发货"><ReadValue value={detail.shipped || '未发货'} /></Field>}
            <Field label="创建方式"><ReadValue value={detail.createMethodLabel} /></Field>
          </div>
          {detail.quoteDetails ? (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-[#40525b]">报价格明细</span>
              <ClampedTextarea value={detail.quoteDetails} readOnly placeholder="暂无报价格明细" />
            </label>
          ) : null}
          {detail.remark ? (
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-[#40525b]">备注</span>
              <ClampedTextarea value={detail.remark} readOnly placeholder="暂无备注" />
            </label>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2">
            <PersonField label="业务员" person={detail.salesperson} />
            <PersonField label="跟单员" person={detail.handler} />
          </div>
        </div>
      </div>
    </section>
  )
}
