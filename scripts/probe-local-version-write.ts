import '../shared/load-env.js'
import { loadConfig } from '../shared/config.js'
import { getTenantAccessToken } from '../api/src/feishu-auth.js'
import { parseFeishuJson } from '../api/src/feishu-json.js'
import { fetchWithTimeout } from '../shared/http.js'

type ProbeResponse = {
  code?: number
  msg?: string
}

const config = loadConfig()
const { tenant_access_token } = await getTenantAccessToken(config)
const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
const tableId = config.FEISHU_QUOTE_TABLE_ID
const recordId = 'rec27Z6DxNDIYE'

async function tryWrite(label, fields) {
  const url = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${tableId}/records/${recordId}`
  const response = await fetchWithTimeout(url, {
    method: 'PUT',
    headers: { authorization: `Bearer ${tenant_access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  try {
    const body = await parseFeishuJson<ProbeResponse>(response, {
      topLevel: true,
      invalidResponseCode: 'probe_local_version_invalid_response',
      requestFailedCode: 'probe_local_version_failed',
    })
    console.log(label, body.code ?? 0, body.msg)
  } catch (error) {
    console.log(label, 'error', error instanceof Error ? error.message : 'unknown')
  }
}

await tryWrite('number', { '本地版本': 111 })
await tryWrite('string', { '本地版本': '111' })
await tryWrite('float', { '本地版本': 111.0 })
