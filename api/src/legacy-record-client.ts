import { createHmac, randomBytes } from 'node:crypto'
import type { AppConfig } from '../../shared/config.js'
import { legacyRecordViewSchema, type LegacyReadIdentity, type LegacyRecordKind } from '../../shared/legacy-record-view.js'
import { readResponseBufferWithLimit } from './response-body.js'

const ROOT = '/api/integrations/aibj/records'
export class LegacyRecordError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}

export function signLegacyReadRequest(secret: string, path: string, identity: LegacyReadIdentity, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({
    version: 1, audience: 'aibj-legacy-record-read', method: 'GET', path,
    ...identity, issuedAt: now, nonce: randomBytes(24).toString('base64url'),
  })).toString('base64url')
  return `${payload}.${createHmac('sha256', secret).update(payload).digest('hex')}`
}

async function requestLegacy(config: AppConfig, path: string, identity: LegacyReadIdentity, maxBytes: number) {
  if (!config.LEGACY_RECORD_BRIDGE_SECRET) throw new LegacyRecordError(503, '旧系统查看衔接尚未启用，请联系管理员完成配置。')
  const base = new URL(config.LEGACY_QUOTE_PUBLIC_BASE_URL)
  if (base.username || base.password || (base.protocol !== 'https:' && !(config.NODE_ENV !== 'production' && base.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(base.hostname)))) {
    throw new LegacyRecordError(503, '旧系统查看地址配置无效，请联系管理员。')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), config.LEGACY_RECORD_REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(new URL(path, base.origin), {
      method: 'GET', redirect: 'error', signal: controller.signal,
      headers: { 'x-aibj-assertion': signLegacyReadRequest(config.LEGACY_RECORD_BRIDGE_SECRET, path, identity) },
    })
    const buffer = await readResponseBufferWithLimit(response, maxBytes)
    if (!response.ok) {
      if ([401, 403].includes(response.status)) throw new LegacyRecordError(403, '旧系统未允许当前身份查看这条记录，请核对旧系统权限或衔接配置。')
      if ([404, 410].includes(response.status)) throw new LegacyRecordError(404, '旧记录不存在、已删除，或旧系统尚未接入免重复登录。')
      throw new LegacyRecordError(502, '旧系统暂时无法读取，请稍后重试。')
    }
    return { buffer, contentType: response.headers.get('content-type') ?? '' }
  } catch (error) {
    if (error instanceof LegacyRecordError) throw error
    // Provider errors may contain connection credentials or assertions; expose only this fixed message.
    throw new LegacyRecordError(502, '连接旧系统失败或超时，请稍后重试。')
  } finally { clearTimeout(timer); controller.abort() }
}

export async function readLegacyRecord(config: AppConfig, kind: LegacyRecordKind, recordId: string, identity: LegacyReadIdentity) {
  const result = await requestLegacy(config, `${ROOT}/${kind}/${encodeURIComponent(recordId)}`, identity, 8 * 1024 * 1024)
  try {
    const parsed = legacyRecordViewSchema.parse(JSON.parse(result.buffer.toString('utf8')))
    if (parsed.kind !== kind || parsed.recordId !== recordId) throw new Error('record_mismatch')
    return parsed
  } catch { throw new LegacyRecordError(502, '旧系统返回的记录资料不完整，请稍后重试。') }
}

export async function readLegacyImage(config: AppConfig, kind: LegacyRecordKind, recordId: string, fileToken: string, identity: LegacyReadIdentity) {
  const result = await requestLegacy(config, `${ROOT}/${kind}/${encodeURIComponent(recordId)}/images/${encodeURIComponent(fileToken)}`, identity, 32 * 1024 * 1024)
  if (!/^image\/(?:png|jpeg|gif|webp|bmp|avif)(?:\s*;|$)/i.test(result.contentType)) throw new LegacyRecordError(502, '旧系统返回的图片格式无法显示。')
  return result
}
