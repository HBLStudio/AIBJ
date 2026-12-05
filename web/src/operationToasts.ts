export type OperationToast = { id: string; tone: 'info' | 'loading' | 'success' | 'failure'; title: string; detail?: string; action?: { label: string; onClick: () => void } }

const REQUEST_ID_SUFFIX = /\s*请求 ID：(\S+)\s*$/i

export function upsertToast(current: OperationToast[], next: OperationToast, limit = 4): OperationToast[] {
  return [...current.filter((toast) => toast.id !== next.id), next].slice(-limit)
}

export function operationRecordToastLine(recordLabel?: string | null) {
  const label = recordLabel?.trim()
  return label && label !== '当前操作' ? `记录：${label}` : null
}

export function operationSubmittingToast(label: string, recordLabel?: string | null): Pick<OperationToast, 'title' | 'detail'> {
  return {
    title: `${label}已提交，后台处理中`,
    detail: operationRecordToastLine(recordLabel) ?? undefined,
  }
}

export function operationSuccessToast(title: string, recordLabel?: string | null, detail?: string): Pick<OperationToast, 'title' | 'detail'> {
  const record = operationRecordToastLine(recordLabel)
  const rest = detail?.trim() || '业务数据已保存。'
  return { title, detail: [record, rest].filter(Boolean).join('；') }
}

export function operationFailureToast(label: string, error: string, requestId?: string | null, recordLabel?: string | null): Pick<OperationToast, 'title' | 'detail'> {
  const trimmed = error.trim()
  const fromMessage = trimmed.match(REQUEST_ID_SUFFIX)?.[1] ?? null
  const reason = trimmed.replace(REQUEST_ID_SUFFIX, '').trim()
  const id = requestId || fromMessage
  const record = operationRecordToastLine(recordLabel)
  const parts = [
    record,
    reason || '可在通知中查看失败详情后重试。',
    id ? `请求 ID：${id}` : null,
  ].filter(Boolean)
  return { title: `${label}失败`, detail: parts.join(' ') }
}

export function operationFailureToastMessage(label: string, error: string, requestId?: string | null): string {
  const toast = operationFailureToast(label, error, requestId)
  return toast.detail ? `${toast.title}：${toast.detail}` : toast.title
}
