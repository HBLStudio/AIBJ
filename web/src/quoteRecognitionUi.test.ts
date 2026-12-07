import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatRecognitionClock,
  isQuoteRecognizing,
  QUOTE_RECOGNITION_TIMEOUT_MS,
  quoteListReturnPath,
  quoteListRowTone,
  quoteRecognitionOverlayLabel,
} from './quoteRecognitionUi'

test('treats only 识别中 as blocked recognition', () => {
  assert.equal(isQuoteRecognizing({ recognitionStatus: '识别中' }), true)
  assert.equal(isQuoteRecognizing({ recognitionStatus: '识别成功' }), false)
  assert.equal(isQuoteRecognizing({ recognitionStatus: null }), false)
  assert.equal(isQuoteRecognizing({ recognitionStatus: undefined }), false)
  assert.equal(isQuoteRecognizing({ recognitionStatus: '识别中', legacySystemId: 'recOld1' }), true)
})

test('formats elapsed recognition time as m:ss', () => {
  const start = '2026-09-11T02:00:00.000Z'
  const now = Date.parse(start)
  assert.equal(formatRecognitionClock(start, now), '0:00')
  assert.equal(formatRecognitionClock(start, now + 12_000), '0:12')
  assert.equal(formatRecognitionClock(start, now + 80_000), '1:20')
  assert.equal(formatRecognitionClock(null, now), null)
  assert.equal(formatRecognitionClock('not-a-date', now), null)
})

test('uses overlay labels for queued, running, and timed-out recognition', () => {
  const start = '2026-09-11T02:00:00.000Z'
  const now = Date.parse(start) + 76_000
  assert.equal(quoteRecognitionOverlayLabel({ recognitionStatus: '识别成功', recognitionStartedAt: start }, now), null)
  assert.equal(quoteRecognitionOverlayLabel({ recognitionStatus: '识别中', recognitionStartedAt: null }, now), '排队')
  assert.equal(quoteRecognitionOverlayLabel({ recognitionStatus: '识别中', recognitionStartedAt: start }, now), '1:16')
  assert.equal(quoteRecognitionOverlayLabel({
    recognitionStatus: '识别中',
    recognitionStartedAt: start,
  }, Date.parse(start) + QUOTE_RECOGNITION_TIMEOUT_MS), '超时')
  assert.equal(quoteRecognitionOverlayLabel({
    recognitionStatus: '识别中',
    recognitionStartedAt: start,
    legacySystemId: 'recOld1',
  }, now), '1:16')
})

test('returns to the quote list unless a same-origin return path is present', () => {
  assert.equal(quoteListReturnPath(undefined), '/quotes')
  assert.equal(quoteListReturnPath({ returnTo: '/quotes?status=业务确认' }), '/quotes?status=业务确认')
  assert.equal(quoteListReturnPath({ returnTo: '//evil.example' }), '/quotes')
  assert.equal(quoteListReturnPath({ returnTo: 'https://evil.example/' }), '/quotes')
})

test('uses amber rows for recognizing quotes and keeps unread success green', () => {
  assert.equal(quoteListRowTone({ recognizing: true, unreadRecognition: false, selected: true }).row.includes('bg-warning-surface'), true)
  assert.equal(quoteListRowTone({ recognizing: false, unreadRecognition: true, selected: false }).row.includes('bg-[#ecf8f2]'), true)
  assert.equal(quoteListRowTone({ recognizing: false, unreadRecognition: false, selected: true }).row.includes('bg-brand-surface'), true)
  assert.equal(quoteListRowTone({ recognizing: false, unreadRecognition: false, selected: false, urgent: true }).row.includes('bg-danger-surface'), true)
  assert.equal(quoteListRowTone({ recognizing: false, unreadRecognition: true, selected: true, urgent: true }).row.includes('bg-[#fde8e1]'), true)
  assert.equal(quoteListRowTone({ recognizing: true, unreadRecognition: false, selected: false, urgent: true }).row.includes('bg-warning-surface'), true)
})
