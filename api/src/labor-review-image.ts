import { createLogger } from '../../shared/logger.js'
const log = createLogger('labor-review-notification')

/** The preview is optional; database, configuration and message-send errors still fail normally. */
export async function loadLaborReviewImage<T>(load: () => Promise<T>, notificationId: string): Promise<{ image: T | null; unavailable: boolean }> {
  try { return { image: await load(), unavailable: false } }
  catch (error) {
    const code = error instanceof Error ? error.message : ''
    if (code !== 'feishu_attachment_download_failed' && code !== 'external_request_timeout'
      && !code.startsWith('response_body_too_large:')
      && !(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error
    log.warn('Product preview unavailable; delivering review reminder with an explicit image notice', { notificationId, errorCode: code })
    return { image: null, unavailable: true }
  }
}
