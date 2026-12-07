import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, RefreshCw, RotateCcw, Search, Send, Users } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { ConfirmDialog } from './ConfirmDialog'
import { LoadingStatus } from './LoadingStatus'
import { formatDateTime } from './OperationsFormat'
import { UiButton } from './UiButton'
import { isCollaborationActiveContractStatus } from '../../shared/collaboration-contract-status'

type OutboxItem = {
  event_id: string
  contract_id: string
  contract_business_id?: string | null
  supplier_name?: string | null
  sync_seq: string | number
  event_type: string
  data_scope: string
  status: 'pending' | 'failed' | 'dead' | 'sent' | string
  attempts: number
  last_error: string | null
  receipt_id: string | null
  business_status: string | null
  next_attempt_at: string | null
  sent_at: string | null
  created_at: string
}

type PersonnelSummary = {
  configured: boolean
  env: string | null
  dataScope: string | null
  versionedSnapshot: boolean
  purchasers: number
  followers: number
  total: number
}

type SupplierContract = {
  id: string
  businessId: string | null
  sku: string | null
  orderType?: string | null
  supplierCode?: string | null
  supplierName: string | null
  purchaser?: { name?: string } | null
  contractStatus: string
  recordScope?: 'regular' | 'test'
}

type CollaborationReview = {
  contractId: string
  expectedSequence: number
  attachments: Array<{
    attachmentId: string
    category: string
    sourceAttachmentId: string
    sourceDigest: string | null
  }>
}

type BackfillResult = { ok: true; mode: 'backfill'; skipped?: boolean; syncSeq: number; digest?: string }

const OUTBOX_STATUS_FILTERS = [
  { id: '', label: '全部' },
  { id: 'pending', label: '待发送' },
  { id: 'failed', label: '重试中/失败' },
  { id: 'dead', label: '死信' },
  { id: 'sent', label: '已送达' },
] as const

const OUTBOX_STATUS_META: Record<string, { label: string; cls: string }> = {
  pending: { label: '待发送', cls: 'bg-[#fff6e8] text-[#9a6700]' },
  failed: { label: '失败重试中', cls: 'bg-[#fff7f5] text-[#a94a36]' },
  dead: { label: '死信', cls: 'bg-[#fdeceb] text-[#a94a36]' },
  sent: { label: '已送达', cls: 'bg-[#eef8f5] text-[#0f5c4c]' },
}

export function OperationsSupplierCollaborationTab({ refreshSeq = 0 }: { refreshSeq?: number }) {
  const [summary, setSummary] = useState<PersonnelSummary | null>(null)
  const [outboxStatus, setOutboxStatus] = useState<string>('')
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [syncingPersonnel, setSyncingPersonnel] = useState(false)
  const [personnelMessage, setPersonnelMessage] = useState<string | null>(null)
  const [resendTarget, setResendTarget] = useState<OutboxItem | null>(null)
  const [resending, setResending] = useState(false)

  // Controlled contract backfill state
  const [contractNumber, setContractNumber] = useState('')
  const [contract, setContract] = useState<SupplierContract | null>(null)
  const [review, setReview] = useState<CollaborationReview | null>(null)
  const [backfillReason, setBackfillReason] = useState('')
  const [imageMode, setImageMode] = useState<'pending' | 'approved'>('pending')
  const [selectedImageIds, setSelectedImageIds] = useState<string[]>([])
  const [searching, setSearching] = useState(false)
  const [confirmBackfillOpen, setConfirmBackfillOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [backfillError, setBackfillError] = useState<string | null>(null)
  const [backfillMessage, setBackfillMessage] = useState<string | null>(null)

  const controllerRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const loadCollaboration = useCallback(async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: '50' })
      if (outboxStatus) params.set('status', outboxStatus)
      const [nextSummary, nextOutbox] = await Promise.all([
        requestJson<PersonnelSummary>('/api/integrations/supplier-collaboration/personnel-summary', { signal: controller.signal }),
        requestJson<{ items: OutboxItem[] }>(`/api/integrations/supplier-collaboration/outbox?${params.toString()}`, { signal: controller.signal }),
      ])
      if (controller.signal.aborted || !mountedRef.current) return
      setSummary(nextSummary)
      setOutboxItems(nextOutbox.items ?? [])
    } catch (reason) {
      if (controller.signal.aborted || !mountedRef.current) return
      setError(readableApiError(reason, '供应商协作数据暂时不可用，请稍后重试。'))
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        if (!controller.signal.aborted && mountedRef.current) setLoading(false)
      }
    }
  }, [outboxStatus])

  useEffect(() => {
    mountedRef.current = true
    void loadCollaboration()
    return () => {
      mountedRef.current = false
      controllerRef.current?.abort()
    }
  }, [loadCollaboration, refreshSeq])

  const syncPersonnel = async () => {
    setSyncingPersonnel(true)
    setPersonnelMessage(null)
    setError(null)
    try {
      const result = await requestJson<{ ok: boolean; syncedAt: string }>('/api/integrations/supplier-collaboration/personnel-sync', { method: 'POST' })
      if (!mountedRef.current) return
      setPersonnelMessage(`已于 ${formatDateTime(result.syncedAt)} 将当前有效采购员与跟单员名单推送至 SRM。`)
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableApiError(reason, '推送采购员/跟单员名单失败，请检查 SRM 连通性。'))
    } finally {
      if (mountedRef.current) setSyncingPersonnel(false)
    }
  }

  const confirmResend = async () => {
    if (!resendTarget) return
    setResending(true)
    setError(null)
    try {
      await requestJson('/api/integrations/supplier-collaboration/redeliveries', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'resend', eventId: resendTarget.event_id }),
      })
      if (!mountedRef.current) return
      setResendTarget(null)
      await loadCollaboration()
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableApiError(reason, '事件重发失败，请稍后重试。'))
    } finally {
      if (mountedRef.current) setResending(false)
    }
  }

  const searchContract = async () => {
    const value = contractNumber.trim()
    setBackfillError(null)
    setBackfillMessage(null)
    setContract(null)
    setReview(null)
    setSelectedImageIds([])
    if (!value) {
      setBackfillError('请输入完整的合同编号。')
      return
    }
    setSearching(true)
    try {
      const query = new URLSearchParams({ query: value, page: '1', pageSize: '20' })
      const result = await requestJson<{ records: SupplierContract[] }>(`/api/supplier-contracts?${query.toString()}`)
      const match = result.records.find((item) => item.businessId === value)
      if (!match) {
        setBackfillError('未找到完全匹配的合同编号；未提交任何变更。')
        return
      }
      setContract(match)
      const nextReview = await requestJson<CollaborationReview>(`/api/integrations/supplier-collaboration/review/${encodeURIComponent(match.id)}`)
      setReview(nextReview)
    } catch (reason) {
      setBackfillError(readableApiError(reason, '合同核对失败；请确认该合同已下发且符合当前协作范围。'))
    } finally {
      setSearching(false)
    }
  }

  const eligible = Boolean(
    contract
      && review
      && contract.supplierCode
      && isCollaborationActiveContractStatus(contract.contractStatus)
      && backfillReason.trim().length > 0,
  )

  const submitBackfill = async () => {
    if (!contract || !review || !eligible || submitting) return
    setBackfillError(null)
    setBackfillMessage(null)
    setSubmitting(true)
    try {
      const approvedImages = imageMode === 'approved'
        ? review.attachments
          .filter((item) => selectedImageIds.includes(item.attachmentId) && item.sourceDigest)
          .map((item) => ({ attachmentId: item.attachmentId, sourceDigest: item.sourceDigest! }))
        : []
      const payload = imageMode === 'pending'
        ? {
          mode: 'backfill',
          contractId: contract.id,
          supplierCode: contract.supplierCode,
          expectedSequence: review.expectedSequence,
          reason: backfillReason.trim(),
          imagePolicy: 'pending' as const,
          approvedImages: [],
        }
        : {
          mode: 'backfill',
          contractId: contract.id,
          supplierCode: contract.supplierCode,
          expectedSequence: review.expectedSequence,
          reason: backfillReason.trim(),
          approvedImages,
        }
      const result = await requestJson<BackfillResult>('/api/integrations/supplier-collaboration/redeliveries', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!mountedRef.current) return
      setConfirmBackfillOpen(false)
      setBackfillMessage(result.skipped
        ? `现有资料摘要未变化，未新建版本；当前序号 ${result.syncSeq}。`
        : `已提交合同新版，回执序号 ${result.syncSeq}，已进入外发队列。`)
      setReview(await requestJson<CollaborationReview>(`/api/integrations/supplier-collaboration/review/${encodeURIComponent(contract.id)}`))
      await loadCollaboration()
    } catch (reason) {
      if (!mountedRef.current) return
      setBackfillError(readableApiError(reason, '提交结果未确认，请先重新核对合同版本，不要直接重复提交。'))
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  const toggleImage = (id: string) => {
    setSelectedImageIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  return <div className="space-y-4">
    {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span>{error}</span><button type="button" onClick={() => void loadCollaboration()} title="重试加载" aria-label="重试加载" className="grid size-8 shrink-0 place-items-center rounded-md border border-[#e6aa9c] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button></div>}

    <section className="rounded-lg border border-[#dce5e6] bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Users size={18} className="text-[#087f68]" aria-hidden="true" />
            <h2 className="text-base font-semibold text-[#263c43]">SRM 协作通道与人员名单</h2>
            {summary && <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${summary.configured ? 'border-[#b9d8cf] bg-[#eef8f5] text-[#0f5c4c]' : 'border-[#dce5e6] bg-[#f8fafb] text-[#607078]'}`}>{summary.configured ? `已接入 · ${summary.env ?? '—'} / ${summary.dataScope ?? '—'}` : '未配置目标地址'}</span>}
          </div>
          <p className="mt-1 text-xs leading-5 text-[#607078]">
            采购员与跟单员统一在本系统维护，系统会定时将当前有效飞书身份名单推送至 SRM。
            {summary ? ` 当前有效采购员 ${summary.purchasers} 人、跟单员 ${summary.followers} 人（去重共 ${summary.total} 人）。` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void syncPersonnel()}
          disabled={syncingPersonnel || !summary?.configured}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-[#dce5e6] bg-white px-3 text-xs font-semibold text-[#087f68] hover:border-[#8fbcb0] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={14} className={syncingPersonnel ? 'animate-spin' : ''} />
          {syncingPersonnel ? '推送中…' : '立即同步岗位名单'}
        </button>
      </div>
      {personnelMessage && <p role="status" className="mt-3 rounded-md border border-[#b9d8cf] bg-[#eef8f5] px-3 py-2 text-xs text-[#0f5c4c]">{personnelMessage}</p>}
    </section>

    <section className="rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf1f2] px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-[#2a3c45]">外发队列与回执</h2>
          <p className="mt-0.5 text-xs text-[#607078]">查看合同协同事件的发送状态、回执编号及失败重发（最多展示最近 50 条）。</p>
        </div>
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="外发状态筛选">
          {OUTBOX_STATUS_FILTERS.map((item) => (
            <button
              key={item.id || 'all'}
              type="button"
              role="tab"
              aria-selected={outboxStatus === item.id}
              onClick={() => setOutboxStatus(item.id)}
              className={`h-8 rounded-md px-2.5 text-xs font-semibold ${outboxStatus === item.id ? 'bg-[#087f68] text-white' : 'border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68]'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {loading && outboxItems.length === 0
        ? <div className="px-4 py-10 text-center text-sm text-[#607078]"><LoadingStatus>正在加载外发记录...</LoadingStatus></div>
        : outboxItems.length === 0
          ? <div className="px-4 py-10 text-center text-sm text-[#607078]"><CheckCircle2 size={20} className="mx-auto mb-2 text-[#087f68]" />当前筛选条件下暂无外发事件</div>
          : <div className="overflow-x-auto"><table className="w-full min-w-[920px] text-left text-sm"><thead className="bg-[#f8fafb] text-xs text-[#607078]"><tr>
            <th className="px-4 py-3 font-medium">时间</th>
            <th className="px-4 py-3 font-medium">合同 / 供应商</th>
            <th className="px-4 py-3 font-medium">事件与版本</th>
            <th className="px-4 py-3 font-medium">状态</th>
            <th className="px-4 py-3 font-medium">回执 / 异常</th>
            <th className="px-4 py-3 text-right font-medium">操作</th>
          </tr></thead><tbody>{outboxItems.map((item) => {
            const meta = OUTBOX_STATUS_META[item.status] ?? { label: item.status, cls: 'bg-[#f2f5f6] text-[#607078]' }
            const canResend = item.status === 'failed' || item.status === 'dead'
            return <tr key={item.event_id} className="border-t border-[#edf1f2] align-top">
              <td className="whitespace-nowrap px-4 py-3 text-xs text-[#607078]">{formatDateTime(item.sent_at ?? item.created_at)}</td>
              <td className="px-4 py-3">
                <p className="font-mono text-xs font-semibold text-[#263c43]">{item.contract_business_id || item.contract_id.slice(0, 8)}</p>
                <p className="mt-0.5 text-xs text-[#607078]">{item.supplier_name || '—'} · {item.data_scope}</p>
              </td>
              <td className="px-4 py-3 text-xs text-[#40525b]">
                <p className="font-medium">{item.event_type}</p>
                <p className="mt-0.5 text-[#607078]">第 {item.sync_seq} 版 · 已尝试 {item.attempts} 次</p>
              </td>
              <td className="px-4 py-3"><span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${meta.cls}`}>{meta.label}</span></td>
              <td className="max-w-[300px] px-4 py-3 text-xs text-[#607078]">
                {item.receipt_id && <p className="truncate font-mono text-[#0f5c4c]" title={item.receipt_id}>回执：{item.receipt_id}</p>}
                {item.business_status && <p className="mt-0.5">{item.business_status}</p>}
                {item.last_error && <p className="mt-0.5 flex items-start gap-1 break-words text-[#a94a36]"><AlertTriangle size={12} className="mt-0.5 shrink-0" /><span>{item.last_error}</span></p>}
                {!item.receipt_id && !item.business_status && !item.last_error && '—'}
              </td>
              <td className="px-4 py-3 text-right">
                {canResend
                  ? <button type="button" onClick={() => setResendTarget(item)} className="inline-flex h-8 items-center gap-1 rounded-md border border-[#b9d8cf] bg-white px-2.5 text-xs font-semibold text-[#087f68] hover:bg-[#eef8f5]"><RotateCcw size={12} />重发</button>
                  : <span className="text-xs text-[#9aa7a8]">—</span>}
              </td>
            </tr>
          })}</tbody></table></div>}
    </section>

    <section className="space-y-4 rounded-lg border border-[#dce5e6] bg-white p-4 sm:p-5">
      <div>
        <div className="flex items-center gap-2">
          <Send size={17} className="text-[#087f68]" aria-hidden="true" />
          <h2 className="text-base font-semibold text-[#263c43]">受控合同核对与补推</h2>
        </div>
        <p className="mt-1 text-xs leading-5 text-[#607078]">按合同编号精确核对已下发合同的当前协同版本、供应商唯一编号及候选图片，填写依据后受控生成新版协同事件；不改合同正文与归档 Excel。</p>
      </div>

      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); void searchContract() }}>
        <label className="sr-only" htmlFor="collaboration-contract-number">合同编号</label>
        <input id="collaboration-contract-number" value={contractNumber} onChange={(event) => setContractNumber(event.target.value)} placeholder="输入完整合同编号（如 HT202612050001）" className="h-10 min-w-0 flex-1 rounded-md border border-[#cfdcdf] px-3 text-sm outline-none focus:border-[#087f68]" />
        <UiButton type="submit" disabled={searching} variant="primary" size="lg"><Search size={15} />{searching ? '核对中…' : '核对合同'}</UiButton>
      </form>

      {backfillError && <p role="alert" className="rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]">{backfillError}</p>}
      {backfillMessage && <p role="status" className="rounded-md border border-[#b7dfd3] bg-[#f1faf7] px-3 py-2 text-sm text-[#176b58]">{backfillMessage}</p>}

      {contract && <div className="space-y-4 rounded-md border border-[#e4ebec] p-4">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-xs text-[#718188]">合同编号 / SKU</dt><dd className="mt-0.5 font-medium text-[#263c43]">{contract.businessId} / {contract.sku || '未填写'}</dd></div>
          <div><dt className="text-xs text-[#718188]">已保存订单类型</dt><dd className="mt-0.5 font-medium text-[#263c43]">{contract.orderType || '未填写'}</dd></div>
          <div><dt className="text-xs text-[#718188]">供应商 / 唯一编号</dt><dd className="mt-0.5 font-medium text-[#263c43]">{contract.supplierName || '未填写'} / {contract.supplierCode || '未核定'}</dd></div>
          <div><dt className="text-xs text-[#718188]">采购员 / 合同状态</dt><dd className="mt-0.5 font-medium text-[#263c43]">{contract.purchaser?.name || '未填写'} / {contract.contractStatus}</dd></div>
          <div><dt className="text-xs text-[#718188]">当前协作版本</dt><dd className="mt-0.5 font-medium text-[#263c43]">第 {review?.expectedSequence ?? '—'} 版</dd></div>
          <div><dt className="text-xs text-[#718188]">数据范围</dt><dd className="mt-0.5 font-medium text-[#263c43]">{contract.recordScope === 'test' ? '隔离测试' : '正式业务'}</dd></div>
        </dl>

        {review && <div className="space-y-3 rounded-md bg-[#f7f9f9] p-3 text-xs text-[#40525b]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-[#263c43]">图片外发策略：</span>
            <label className="inline-flex items-center gap-1.5"><input type="radio" name="collab-image-mode" checked={imageMode === 'pending'} onChange={() => setImageMode('pending')} className="accent-[#087f68]" />暂不外发图片（保持待补）</label>
            <label className="inline-flex items-center gap-1.5"><input type="radio" name="collab-image-mode" checked={imageMode === 'approved'} onChange={() => setImageMode('approved')} className="accent-[#087f68]" />按勾选核准候选图片（{review.attachments.length} 项）</label>
          </div>
          {imageMode === 'approved' && (review.attachments.length === 0
            ? <p className="text-[#607078]">当前合同暂无可核准的候选图片。</p>
            : <ul className="space-y-1.5 border-t border-[#e5ecee] pt-2">{review.attachments.map((item) => (
              <li key={item.attachmentId} className="flex items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" checked={selectedImageIds.includes(item.attachmentId)} disabled={!item.sourceDigest} onChange={() => toggleImage(item.attachmentId)} className="size-4 accent-[#087f68]" />
                  <span className="font-medium">{item.category}</span>
                  <span className="font-mono text-[11px] text-[#607078]">{item.attachmentId.slice(0, 12)}</span>
                </label>
                <span className="text-[11px] text-[#607078]">{item.sourceDigest ? '原件可读' : '原件不可读'}</span>
              </li>
            ))}</ul>)}
        </div>}

        <div>
          <label htmlFor="collaboration-backfill-reason" className="block text-xs font-medium text-[#40525b]">补推依据（必填，将记入合同保存履历）</label>
          <input id="collaboration-backfill-reason" value={backfillReason} onChange={(event) => setBackfillReason(event.target.value)} placeholder="说明本次核对与补推的原因" className="mt-1.5 h-10 w-full rounded-md border border-[#cfdcdf] px-3 text-sm outline-none focus:border-[#087f68]" />
        </div>

        {!contract.supplierCode && <p className="text-xs text-[#a94a36]">该合同尚未核定供应商唯一编号，无法提交补推。</p>}
        {!isCollaborationActiveContractStatus(contract.contractStatus) && <p className="text-xs text-[#a94a36]">仅允许对已下发、变更待下发或变更已重发的合同执行补推。</p>}

        <UiButton type="button" disabled={!eligible || submitting} onClick={() => setConfirmBackfillOpen(true)} variant="primary" size="md">
          {submitting ? '提交中…' : '提交受控补推'}
        </UiButton>
      </div>}
    </section>

    {resendTarget && <ConfirmDialog
      title="确认重发协作事件"
      message={`将重新投递合同 ${resendTarget.contract_business_id || resendTarget.contract_id} 的第 ${resendTarget.sync_seq} 版（${resendTarget.event_type}）到 SRM。`}
      confirmLabel="确认重发"
      variant="primary"
      busy={resending}
      onConfirm={() => void confirmResend()}
      onCancel={() => { if (!resending) setResendTarget(null) }}
    />}

    {confirmBackfillOpen && contract && review && <ConfirmDialog
      title="确认提交合同协作补推"
      message={`将为合同 ${contract.businessId}（当前第 ${review.expectedSequence} 版）生成新版协同事件。${imageMode === 'pending' ? '本次不外发图片，保持待补。' : `本次随附 ${selectedImageIds.length} 项已核准图片。`}`}
      confirmLabel="确认提交"
      variant="primary"
      busy={submitting}
      onConfirm={() => void submitBackfill()}
      onCancel={() => { if (!submitting) setConfirmBackfillOpen(false) }}
    />}
  </div>
}
