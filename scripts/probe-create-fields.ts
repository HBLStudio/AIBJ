import '../shared/load-env.js'
import { loadConfig } from '../shared/config.js'
import { getTenantAccessToken } from '../api/src/feishu-auth.js'
import { QUOTE_LOCAL_ID_FIELD_ID, QUOTE_LOCAL_VERSION_FIELD_ID } from '../api/src/feishu-base.js'
import { parseFeishuJson } from '../api/src/feishu-json.js'
import { fetchWithTimeout } from '../shared/http.js'

type ProbeResponse = {
  code?: number
  msg?: string
  data?: {
    record?: {
      record_id?: unknown
    }
  }
}

const config = loadConfig()
const { tenant_access_token } = await getTenantAccessToken(config)
const baseToken = config.FEISHU_QUOTE_BASE_TOKEN
const tableId = config.FEISHU_QUOTE_TABLE_ID

async function tryCreate(label, fields) {
  const url = `https://open.feishu.cn/open-apis/bitable/v1/apps/${baseToken}/tables/${tableId}/records`
  const response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { authorization: `Bearer ${tenant_access_token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ fields }),
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  try {
    const body = await parseFeishuJson<ProbeResponse>(response, {
      topLevel: true,
      invalidResponseCode: 'probe_create_fields_invalid_response',
      requestFailedCode: 'probe_create_fields_failed',
    })
    const recordId = body.data?.record?.record_id
    console.log(label, body.code ?? 0, body.msg, typeof recordId === 'string' ? recordId : undefined)
    return body
  } catch (error) {
    console.log(label, 'error', error instanceof Error ? error.message : 'unknown')
    return undefined
  }
}

await tryCreate('name-only-basic', { '产品描述': 'probe', '材质': 'S925', '款式': '戒指', '报价ID': 'probe-name' })
await tryCreate('id-quote', { '产品描述': 'probe2', '材质': 'S925', '款式': '戒指', [QUOTE_LOCAL_ID_FIELD_ID]: 'probe-id' })
await tryCreate('name-version', { '产品描述': 'probe3', '材质': 'S925', '款式': '戒指', '报价ID': 'probe-v', '本地版本': 2 })
await tryCreate('id-version', { '产品描述': 'probe4', '材质': 'S925', '款式': '戒指', [QUOTE_LOCAL_ID_FIELD_ID]: 'probe-vid', [QUOTE_LOCAL_VERSION_FIELD_ID]: 2 })
