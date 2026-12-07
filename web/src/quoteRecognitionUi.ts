import type { QuoteRow } from './quoteTypes'
import { workspaceListReturnPath } from './workspaceReturnPath'
import { urgentListRowTone } from './workspaceUrgentRow'

export const QUOTE_RECOGNITION_TIMEOUT_MS = 5 * 60 * 1000
export const QUOTE_RECOGNITION_BLOCKED_MESSAGE = '正在识别，完成后可打开'

export function isQuoteRecognizing(quote: Pick<QuoteRow, 'recognitionStatus' | 'legacySystemId'>): boolean {
  return quote.recognitionStatus === '识别中'
}

export function formatRecognitionClock(startedAt: string | null | undefined, nowMs: number): string | null {
  if (!startedAt) return null
  const start = Date.parse(startedAt)
  if (!Number.isFinite(start)) return null
  const elapsed = Math.max(0, Math.floor((nowMs - start) / 1000))
  const minutes = Math.floor(elapsed / 60)
  const seconds = elapsed % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function quoteRecognitionOverlayLabel(quote: Pick<QuoteRow, 'recognitionStatus' | 'recognitionStartedAt' | 'legacySystemId'>, nowMs: number): string | null {
  if (!isQuoteRecognizing(quote)) return null
  const start = quote.recognitionStartedAt ? Date.parse(quote.recognitionStartedAt) : Number.NaN
  if (!Number.isFinite(start)) return '排队'
  if (nowMs - start >= QUOTE_RECOGNITION_TIMEOUT_MS) return '超时'
  return formatRecognitionClock(quote.recognitionStartedAt, nowMs) ?? '排队'
}

export function quoteListReturnPath(state: unknown): string {
  return workspaceListReturnPath(state, '/quotes')
}

export function quoteListRowTone(input: { recognizing: boolean; unreadRecognition: boolean; selected: boolean; urgent?: boolean }): { row: string; action: string } {
  if (input.recognizing) {
    return { row: 'bg-warning-surface hover:bg-[#fff1d6]', action: 'bg-warning-surface group-hover:bg-[#fff1d6]' }
  }
  const urgentTone = urgentListRowTone({ urgent: Boolean(input.urgent), selected: input.selected })
  if (urgentTone) return urgentTone
  if (input.unreadRecognition) {
    return { row: 'bg-[#ecf8f2] hover:bg-[#e2f5eb]', action: 'bg-[#ecf8f2] group-hover:bg-[#e2f5eb]' }
  }
  if (input.selected) {
    return { row: 'bg-brand-surface hover:bg-brand-surface-hover/60', action: 'bg-brand-surface group-hover:bg-brand-surface-hover/60' }
  }
  return { row: 'hover:bg-surface-muted', action: 'bg-white group-hover:bg-surface-muted' }
}
