import type { FastifyInstance } from 'fastify'
import type { AppConfig } from '../../shared/config.js'
import { pearlPriceBaseToken, supplierRosterBaseToken } from '../../shared/config.js'
import { fetchWithTimeout } from '../../shared/http.js'
import { getTenantAccessToken } from './feishu-auth.js'
import { parseFeishuJson } from './feishu-json.js'


export const FEISHU_API = 'https://open.feishu.cn/open-apis'

export type EventLogger = Pick<FastifyInstance['log'], 'info' | 'warn' | 'error'>


export async function ensureFeishuQuoteEventSubscription(config: AppConfig, log: EventLogger) {
  const baseTokens = [...new Map([
    { name: 'quote', token: config.FEISHU_QUOTE_BASE_TOKEN },
    { name: 'labor-contract', token: config.FEISHU_LABOR_CONTRACT_BASE_TOKEN },
    { name: 'supplier-roster', token: supplierRosterBaseToken(config) },
    { name: 'production-order', token: config.FEISHU_PRODUCTION_ORDER_BASE_TOKEN },
    { name: 'pearl-price', token: pearlPriceBaseToken(config) },
  ].filter((item): item is { name: string; token: string } => Boolean(item.token)).map((item) => [item.token, item] as const)).values()]
  if (!baseTokens.length || !config.FEISHU_APP_ID || !config.FEISHU_APP_SECRET) {
    log.warn({
      hasBaseToken: baseTokens.length > 0,
      hasAppCredentials: Boolean(config.FEISHU_APP_ID && config.FEISHU_APP_SECRET),
    }, 'Feishu Bitable event subscription skipped')
    return false
  }

  try {
    const { tenant_access_token } = await getTenantAccessToken(config)
    for (const base of baseTokens) {
      const response = await fetchWithTimeout(
        `${FEISHU_API}/drive/v1/files/${encodeURIComponent(base.token)}/subscribe?file_type=bitable`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${tenant_access_token}`,
            'content-type': 'application/json',
          },
          body: '{}',
        },
        config.EXTERNAL_REQUEST_TIMEOUT_MS,
      )
      await parseFeishuJson<Record<string, unknown>>(response, {
        topLevel: true,
        invalidResponseCode: `feishu_${base.name}_bitable_event_subscription_invalid_response`,
        requestFailedCode: `feishu_${base.name}_bitable_event_subscription_failed_${response.status}`,
      })
      log.info({ baseToken: base.token, base: base.name }, 'Feishu Bitable event subscription ready')
    }
    return true
  } catch (error) {
    log.error({ err: error }, 'Feishu Bitable event subscription failed')
    return false
  }
}
