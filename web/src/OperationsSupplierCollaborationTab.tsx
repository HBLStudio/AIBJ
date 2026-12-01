import { useState } from 'react'
import { requestJson } from './apiClient'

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

const TARGETS = new Set(['HT202611270039', 'HT202611270040'])
const BACKFILL_REASON = '按用户授权仅补推合同下单已保存的样品类型；图片不发送并保持待补。'

export function OperationsSupplierCollaborationTab() {
  const [contractNumber, setContractNumber] = useState('')
  const [contract, setContract] = useState<SupplierContract | null>(null)
  const [review, setReview] = useState<CollaborationReview | null>(null)
  const [searching, setSearching] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const searchContract = async () => {
    const value = contractNumber.trim()
    setError(null)
    setMessage(null)
    setContract(null)
    setReview(null)
    if (!value) {
      setError('请输入合同编号。')
      return
    }
    setSearching(true)
    try {
      const query = new URLSearchParams({ query: value, page: '1', pageSize: '20' })
      const result = await requestJson<{ records: SupplierContract[] }>(`/api/supplier-contracts?${query.toString()}`)
      const match = result.records.find(item => item.businessId === value)
      if (!match) {
        setError('未找到完全匹配的合同编号；没有提交任何变更。')
        return
      }
      setContract(match)
      const nextReview = await requestJson<CollaborationReview>(`/api/integrations/supplier-collaboration/review/${encodeURIComponent(match.id)}`)
      setReview(nextReview)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '合同核对失败。')
    } finally {
      setSearching(false)
    }
  }

  const submitBackfill = async () => {
    if (!contract || !review || !TARGETS.has(contract.businessId ?? '') || contract.orderType !== '样品'
      || !contract.supplierCode || contract.recordScope === 'test' || submitting) return
    setError(null)
    setMessage(null)
    setSubmitting(true)
    try {
      const result = await requestJson<BackfillResult>('/api/integrations/supplier-collaboration/redeliveries', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'backfill',
          contractId: contract.id,
          supplierCode: contract.supplierCode,
          expectedSequence: review.expectedSequence,
          reason: BACKFILL_REASON,
          imagePolicy: 'pending',
          approvedImages: [],
        }),
      })
      setMessage(result.skipped
        ? `现有资料摘要未变化，系统未新建版本；当前序号 ${result.syncSeq}。`
        : `已提交合同新版，回执序号 ${result.syncSeq}。请等待供应商系统确认采纳类型。`)
      setReview(await requestJson<CollaborationReview>(`/api/integrations/supplier-collaboration/review/${encodeURIComponent(contract.id)}`))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '提交结果未确认。请先重新核对合同版本，不要直接重复提交。')
    } finally {
      setSubmitting(false)
    }
  }

  const eligible = Boolean(contract && review && TARGETS.has(contract.businessId ?? '')
    && contract.orderType === '样品' && contract.supplierCode && contract.recordScope !== 'test'
    && ['已下发', '合同已变更'].includes(contract.contractStatus))

  return <section className="space-y-4 rounded-lg border border-[#dce5e6] bg-white p-4 sm:p-5">
    <div>
      <h2 className="text-lg font-semibold text-[#263c43]">供应商协作补推</h2>
      <p className="mt-1 text-sm leading-6 text-[#607078]">仅逐笔处理本次获准的两份展晨合同；读取已保存订单类型，不改合同正文、供应商归属或 Excel 文件。</p>
    </div>

    <form className="flex flex-col gap-2 sm:flex-row" onSubmit={event => { event.preventDefault(); void searchContract() }}>
      <label className="sr-only" htmlFor="collaboration-contract-number">合同编号</label>
      <input id="collaboration-contract-number" value={contractNumber} onChange={event => setContractNumber(event.target.value)} placeholder="输入合同编号" className="min-w-0 flex-1 rounded-md border border-[#cfdcdf] px-3 py-2 text-sm outline-none focus:border-[#087f68]" />
      <button type="submit" disabled={searching} className="rounded-md border border-[#cfdcdf] px-4 py-2 text-sm font-semibold text-[#38545c] hover:bg-[#f6f9f9] disabled:opacity-50">{searching ? '核对中…' : '核对合同'}</button>
    </form>

    {error && <p role="alert" className="rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]">{error}</p>}
    {message && <p role="status" className="rounded-md border border-[#b7dfd3] bg-[#f1faf7] px-3 py-2 text-sm text-[#176b58]">{message}</p>}

    {contract && <div className="space-y-3 rounded-md border border-[#e4ebec] p-3 sm:p-4">
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="text-[#718188]">合同编号 / SKU</dt><dd className="font-medium text-[#263c43]">{contract.businessId} / {contract.sku || '未填写'}</dd></div>
        <div><dt className="text-[#718188]">已保存订单类型</dt><dd className="font-medium text-[#263c43]">{contract.orderType || '未填写'}</dd></div>
        <div><dt className="text-[#718188]">供应商 / 唯一编号</dt><dd className="font-medium text-[#263c43]">{contract.supplierName || '未填写'} / {contract.supplierCode || '未核定'}</dd></div>
        <div><dt className="text-[#718188]">采购员 / 合同状态</dt><dd className="font-medium text-[#263c43]">{contract.purchaser?.name || '未填写'} / {contract.contractStatus}</dd></div>
        <div><dt className="text-[#718188]">当前协作版本</dt><dd className="font-medium text-[#263c43]">第 {review?.expectedSequence ?? '—'} 版</dd></div>
        <div><dt className="text-[#718188]">范围</dt><dd className="font-medium text-[#263c43]">{contract.recordScope === 'test' ? '隔离测试' : '正式业务'}</dd></div>
      </dl>
      <div className="rounded-md bg-[#f7f9f9] px-3 py-2 text-sm text-[#536970]">
        <p className="font-semibold">图片处理：不读取、不采纳、不发送图片</p>
        <p className="mt-1">本次新版明确将「产品图」与「最终确认图片」标为待补，附件清单为空；不会复用旧版图片。</p>
        {review && <p className="mt-1">来源图片核对候选 {review.attachments.length} 项；候选摘要仅供管理员核对，不代表获准外发。</p>}
      </div>
      {!eligible && <p className="text-sm text-[#a94a36]">该合同不满足当前批次条件，系统已禁用提交。只允许正式业务、已下发合同且来源订单类型为「样品」的指定合同。</p>}
      <button type="button" disabled={!eligible || submitting} onClick={() => void submitBackfill()} className="rounded-md bg-[#087f68] px-4 py-2 text-sm font-semibold text-white hover:bg-[#066b58] disabled:cursor-not-allowed disabled:opacity-50">{submitting ? '提交中…' : '仅补推样品类型（图片待补）'}</button>
    </div>}
  </section>
}
