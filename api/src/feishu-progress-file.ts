import type { AppConfig } from '../../shared/config.js'
import { fetchWithTimeout } from '../../shared/http.js'
import { getTenantAccessToken } from './feishu-auth.js'
import { parseFeishuJson } from './feishu-json.js'
import { FEISHU_API } from './feishu-notification-delivery.js'
import { feishuCreateMessageBody } from './feishu-im-message.js'

export async function uploadProgressFile(config: AppConfig, filename: string, buffer: Buffer) {
  const { tenant_access_token } = await getTenantAccessToken(config)
  const form = new FormData()
  form.append('file_type', 'xls')
  form.append('file_name', filename)
  form.append('file', new Blob([new Uint8Array(buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename)
  const response = await fetchWithTimeout(`${FEISHU_API}/im/v1/files`, {
    method: 'POST', headers: { authorization: `Bearer ${tenant_access_token}` }, body: form,
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  const data = await parseFeishuJson<{ file_key?: string }>(response, { dataObject: true, missingDataCode: 'progress_file_key_missing', invalidResponseCode: `progress_file_invalid_${response.status}`, requestFailedCode: `progress_file_upload_failed_${response.status}` })
  if (!data.file_key) throw new Error('progress_file_key_missing')
  return data.file_key
}

export async function sendProgressFile(config: AppConfig, type: 'union_id' | 'chat_id', recipient: string, key: string, uuid: string) {
  const { tenant_access_token } = await getTenantAccessToken(config)
  const url = new URL(`${FEISHU_API}/im/v1/messages`)
  url.searchParams.set('receive_id_type', type)
  const response = await fetchWithTimeout(url, {
    method: 'POST', headers: { authorization: `Bearer ${tenant_access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify(feishuCreateMessageBody({ receiveId: recipient, msgType: 'file', content: JSON.stringify({ file_key: key }), uuid })),
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  const data = await parseFeishuJson<{ message_id?: string }>(response, { dataObject: true, missingDataCode: 'progress_message_id_missing', invalidResponseCode: `progress_send_invalid_${response.status}`, requestFailedCode: `progress_send_failed_${response.status}` })
  if (!data.message_id) throw new Error('progress_message_id_missing')
  return data.message_id
}
