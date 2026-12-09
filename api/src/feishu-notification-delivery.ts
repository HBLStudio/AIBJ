import sharp from 'sharp'
import type { AppConfig } from '../../shared/config.js'
import { fetchWithTimeout } from '../../shared/http.js'
import { getTenantAccessToken } from './feishu-auth.js'
import { feishuCreateMessageBody } from './feishu-im-message.js'
import { parseFeishuJson } from './feishu-json.js'


export const FEISHU_API = 'https://open.feishu.cn/open-apis'
export const FEISHU_MESSAGE_IMAGE_SAFE_BYTES = 8 * 1024 * 1024

type MessageImageInput = { filename: string; contentType: string; buffer: Buffer }

function isFeishuNativeImageType(contentType: string) {
  const normalized = contentType.trim().toLowerCase().split(';')[0] ?? ''
  return ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif'].includes(normalized)
}

function jpegFilename(filename: string) {
  const trimmed = filename.trim() || 'image.jpg'
  return /\.[a-z0-9]{2,5}$/i.test(trimmed) ? trimmed.replace(/\.[a-z0-9]{2,5}$/i, '.jpg') : `${trimmed}.jpg`
}

export function isFeishuImageSizeOrFormatError(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? '')
  return /file size exceed|size exceed|image.*too large|exceed the max value|invalid image|unsupported image|image format|not an image|234001|234007/i.test(text)
}

export async function prepareMessageImageForFeishu(
  image: MessageImageInput,
  options?: { forceCompress?: boolean; maxBytes?: number },
): Promise<MessageImageInput> {
  const maxBytes = options?.maxBytes ?? FEISHU_MESSAGE_IMAGE_SAFE_BYTES
  const needsCompress = options?.forceCompress === true
    || image.buffer.byteLength > maxBytes
    || !isFeishuNativeImageType(image.contentType)
  if (!needsCompress) return image

  const tiers: Array<{ maxEdge: number; quality: number }> = [
    { maxEdge: 2048, quality: 82 },
    { maxEdge: 1600, quality: 74 },
    { maxEdge: 1200, quality: 66 },
    { maxEdge: 900, quality: 56 },
  ]
  let lastResult: Buffer | null = null
  for (const tier of tiers) {
    const compressed = await sharp(image.buffer, { failOn: 'none', limitInputPixels: false })
      .rotate()
      .resize({ width: tier.maxEdge, height: tier.maxEdge, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: tier.quality, mozjpeg: true })
      .toBuffer()
    lastResult = compressed
    if (compressed.byteLength <= maxBytes) {
      return { filename: jpegFilename(image.filename), contentType: 'image/jpeg', buffer: compressed }
    }
  }
  return {
    filename: jpegFilename(image.filename),
    contentType: 'image/jpeg',
    buffer: lastResult ?? image.buffer,
  }
}

async function postMessageImageRaw(config: AppConfig, image: MessageImageInput) {
  const { tenant_access_token } = await getTenantAccessToken(config)
  const form = new FormData()
  form.append('image_type', 'message')
  form.append('image', new Blob([new Uint8Array(image.buffer)], { type: image.contentType }), image.filename)
  const response = await fetchWithTimeout(`${FEISHU_API}/im/v1/images`, {
    method: 'POST', headers: { authorization: `Bearer ${tenant_access_token}` }, body: form,
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  const data = await parseFeishuJson<{ image_key?: string }>(response, { dataObject: true, missingDataCode: 'feishu_message_image_key_missing', invalidResponseCode: `feishu_message_image_upload_invalid_${response.status}`, requestFailedCode: `feishu_message_image_upload_failed_${response.status}` })
  if (!data.image_key) throw new Error('feishu_message_image_key_missing')
  return data.image_key
}

export async function uploadMessageImage(config: AppConfig, image: MessageImageInput) {
  let prepared = image
  let compressed = false
  if (image.buffer.byteLength > FEISHU_MESSAGE_IMAGE_SAFE_BYTES || !isFeishuNativeImageType(image.contentType)) {
    try {
      prepared = await prepareMessageImageForFeishu(image)
      compressed = true
    } catch {
      prepared = image
    }
  }
  try {
    return await postMessageImageRaw(config, prepared)
  } catch (error) {
    if (!compressed && isFeishuImageSizeOrFormatError(error)) {
      const retryImage = await prepareMessageImageForFeishu(image, { forceCompress: true, maxBytes: 4 * 1024 * 1024 })
      return postMessageImageRaw(config, retryImage)
    }
    throw error
  }
}

export async function uploadMessageImageBestEffort(
  config: AppConfig,
  image: MessageImageInput,
): Promise<{ imageKey: string | null; degraded: boolean }> {
  try {
    const imageKey = await uploadMessageImage(config, image)
    return { imageKey, degraded: false }
  } catch (error) {
    if (isFeishuImageSizeOrFormatError(error)) {
      return { imageKey: null, degraded: true }
    }
    throw error
  }
}


export async function sendInteractiveCard(
  config: AppConfig,
  receiveIdType: 'union_id' | 'chat_id',
  receiveId: string,
  card: Record<string, unknown>,
  uuid: string,
) {
  const { tenant_access_token } = await getTenantAccessToken(config)
  const url = new URL(`${FEISHU_API}/im/v1/messages`)
  url.searchParams.set('receive_id_type', receiveIdType)
  const response = await fetchWithTimeout(url, {
    method: 'POST', headers: { authorization: `Bearer ${tenant_access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify(feishuCreateMessageBody({
      receiveId,
      msgType: 'interactive',
      content: JSON.stringify(card),
      uuid,
    })),
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  const data = await parseFeishuJson<{ message_id?: string }>(response, { dataObject: true, missingDataCode: 'feishu_message_id_missing', invalidResponseCode: `feishu_message_send_invalid_${response.status}`, requestFailedCode: `feishu_message_send_failed_${response.status}` })
  if (!data.message_id) throw new Error('feishu_message_id_missing')
  return data.message_id
}


export async function sendInteractiveMessage(config: AppConfig, recipientUnionId: string, card: Record<string, unknown>, uuid: string) {
  return sendInteractiveCard(config, 'union_id', recipientUnionId, card, uuid)
}


export async function sendMessageUrgentApp(config: AppConfig, messageId: string, recipientUnionIds: string[]) {
  const userIdList = [...new Set(recipientUnionIds.map((id) => id.trim()).filter(Boolean))]
  if (!messageId.trim() || !userIdList.length) throw new Error('feishu_urgent_app_input_invalid')
  const { tenant_access_token } = await getTenantAccessToken(config)
  const url = new URL(`${FEISHU_API}/im/v1/messages/${encodeURIComponent(messageId)}/urgent_app`)
  url.searchParams.set('user_id_type', 'union_id')
  const response = await fetchWithTimeout(url, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${tenant_access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ user_id_list: userIdList }),
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  const data = await parseFeishuJson<{ invalid_user_id_list?: unknown }>(response, {
    dataObject: true,
    missingDataCode: 'feishu_urgent_app_missing_data',
    invalidResponseCode: `feishu_urgent_app_invalid_${response.status}`,
    requestFailedCode: `feishu_urgent_app_failed_${response.status}`,
  })
  const invalid = Array.isArray(data.invalid_user_id_list)
    ? data.invalid_user_id_list.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : []
  if (invalid.length) throw new Error('feishu_urgent_app_invalid_user')
}


export async function sendInteractiveChatMessage(config: AppConfig, chatId: string, card: Record<string, unknown>, uuid: string) {
  return sendInteractiveCard(config, 'chat_id', chatId, card, uuid)
}


export async function sendTextMessage(config: AppConfig, recipientUnionId: string, content: string, uuid: string) {
  const { tenant_access_token } = await getTenantAccessToken(config)
  const url = new URL(`${FEISHU_API}/im/v1/messages`)
  url.searchParams.set('receive_id_type', 'union_id')
  const response = await fetchWithTimeout(url, {
    method: 'POST', headers: { authorization: `Bearer ${tenant_access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify(feishuCreateMessageBody({
      receiveId: recipientUnionId,
      msgType: 'text',
      content: JSON.stringify({ text: content }),
      uuid,
    })),
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  const data = await parseFeishuJson<{ message_id?: string }>(response, { dataObject: true, missingDataCode: 'feishu_message_id_missing', invalidResponseCode: `feishu_message_send_invalid_${response.status}`, requestFailedCode: `feishu_message_send_failed_${response.status}` })
  if (!data.message_id) throw new Error('feishu_message_id_missing')
  return data.message_id
}
