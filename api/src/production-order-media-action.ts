import { missingProductionMedia, missingProductionSampleMedia } from '../../shared/production-media.js'

export function applyProductionMediaAction(
  payload: Record<string, unknown>,
  action: 'submit_sample_photos' | 'submit_mold_photos' | 'confirm_mold',
  now: Date,
  needsProductImages = true,
) {
  if (!(action === 'submit_sample_photos' && !needsProductImages)) {
    const missingMedia = action === 'submit_sample_photos'
      ? missingProductionSampleMedia(payload)
      : missingProductionMedia(payload, 'moldImages', '模具影像')
    if (missingMedia) {
      throw Object.assign(new Error(`production_order_sample_${missingMedia}_required`), { statusCode: 400 })
    }
  }
  if (action === 'submit_sample_photos') payload.samplePhotosSubmittedAt = now.toISOString()
  else if (action === 'submit_mold_photos') {
    payload.moldPhotosSubmittedAt = now.toISOString()
    delete payload.moldConfirmedAt
  } else payload.moldConfirmedAt = now.toISOString()
}
