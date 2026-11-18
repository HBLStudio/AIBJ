import { ResponseBodyTooLargeError, readResponseBufferWithLimit } from './response-body.js'
import { FeishuRequestError } from '../../shared/feishu-request.js'

export const MAX_FEISHU_JSON_RESPONSE_BYTES = 8 * 1024 * 1024

type FeishuJsonOptions = {
  invalidResponseCode?: string
  responseTooLargeCode?: string
  requestFailedCode?: string
  missingDataCode?: string
  maxResponseBytes?: number
  topLevel?: boolean
  dataObject?: boolean
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export async function parseFeishuJson<T>(response: Response, options: FeishuJsonOptions = {}): Promise<T> {
  const invalidResponseCode = options.invalidResponseCode ?? 'feishu_response_invalid_json'
  const responseTooLargeCode = options.responseTooLargeCode ?? 'feishu_response_too_large'
  const maxResponseBytes = options.maxResponseBytes ?? MAX_FEISHU_JSON_RESPONSE_BYTES
  let text: string
  try {
    text = (await readResponseBufferWithLimit(response, maxResponseBytes)).toString('utf8')
  } catch (error) {
    if (error instanceof ResponseBodyTooLargeError) throw new Error(responseTooLargeCode, { cause: error })
    throw new Error(invalidResponseCode, { cause: error })
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    if (response.status === 429) throw new FeishuRequestError(429, undefined, 'Too Many Requests', response.headers.get('retry-after'))
    throw new Error(invalidResponseCode, { cause: error })
  }
  if (response.status === 429) {
    throw new FeishuRequestError(429, isObject(raw) && typeof raw.code === 'number' ? raw.code : undefined,
      isObject(raw) && typeof raw.msg === 'string' ? raw.msg : 'Too Many Requests', response.headers.get('retry-after'))
  }
  if (!isObject(raw)) throw new Error(invalidResponseCode)
  const code = raw.code
  const message = raw.msg
  if (code !== undefined && typeof code !== 'number') throw new Error(invalidResponseCode)
  if (message !== undefined && typeof message !== 'string') throw new Error(invalidResponseCode)
  if (!response.ok || (typeof code === 'number' && code !== 0)) {
    throw new FeishuRequestError(response.status, code as number | undefined,
      message || options.requestFailedCode || `Feishu request failed (${response.status})`, response.headers.get('retry-after'))
  }
  if (options.topLevel) {
    if (options.dataObject && !isObject(raw)) throw new Error(invalidResponseCode)
    return raw as T
  }
  if (!Object.prototype.hasOwnProperty.call(raw, 'data') || raw.data == null) {
    throw new Error(options.missingDataCode ?? 'feishu_response_missing_data')
  }
  if (options.dataObject && !isObject(raw.data)) throw new Error(invalidResponseCode)
  return raw.data as T
}
