const { createHmac, timingSafeEqual } = require('node:crypto')
const { formatLegacyRecord, attachments } = require('./legacy-record-format.cjs')
const PREFIX = '/api/integrations/aibj/records/'
const TTL = 30_000

// Dedicated GET-only endpoint. It does not create a browser login or register users.
function createLegacyRecordBridge({ secret, readDetail, readImage, now = Date.now }) {
  const used = new Map()
  return async function handle({ method, path, assertion }) {
    const error = (status, message) => ({ status, body: { error: message } })
    if (method !== 'GET') return error(405, '旧资料仅支持查看。')
    if (typeof secret !== 'string' || secret.length < 32) return error(503, '旧系统查看衔接尚未配置。')
    const match = typeof path === 'string' && path.match(/^\/api\/integrations\/aibj\/records\/(quote|labor)\/(rec[a-zA-Z0-9]{1,197})(?:\/images\/([a-zA-Z0-9_-]{1,500}))?$/)
    if (!match) return error(404, '旧记录不存在。')
    if (typeof assertion !== 'string' || assertion.length > 4096) return error(401, '查看授权无效。')
    const parts = assertion.split('.')
    if (parts.length !== 2 || !/^[a-zA-Z0-9_-]+$/.test(parts[0]) || !/^[a-f0-9]{64}$/.test(parts[1])) return error(401, '查看授权无效。')
    const expected = createHmac('sha256', secret).update(parts[0]).digest()
    if (!timingSafeEqual(expected, Buffer.from(parts[1], 'hex'))) return error(401, '查看授权无效。')
    let claim
    try { claim = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) } catch { return error(401, '查看授权无效。') }
    const time = now()
    if (claim?.version !== 1 || claim.audience !== 'aibj-legacy-record-read' || claim.method !== method || claim.path !== path
      || !Number.isSafeInteger(claim.issuedAt) || time - claim.issuedAt > TTL || claim.issuedAt > time + 5000
      || typeof claim.unionId !== 'string' || !claim.unionId.trim() || claim.unionId.length > 200
      || typeof claim.name !== 'string' || claim.name.length > 200
      || !(claim.role === null || (typeof claim.role === 'string' && claim.role.length <= 80))
      || typeof claim.nonce !== 'string' || !/^[a-zA-Z0-9_-]{32}$/.test(claim.nonce)) return error(401, '查看授权无效。')
    for (const [key, expires] of used) if (expires < time) used.delete(key)
    if (used.has(claim.nonce)) return error(401, '查看授权已使用。')
    if (used.size >= 10_000) return error(503, '查看请求较多，请稍后重试。')
    used.set(claim.nonce, claim.issuedAt + TTL)
    const [, kind, recordId, token] = match
    const identity = { unionId: claim.unionId, name: claim.name, role: claim.role }
    try {
      const record = await readDetail(kind, recordId, identity)
      if (!record || record.recordId !== recordId) return error(404, '旧记录不存在。')
      if (!token) return { status: 200, body: formatLegacyRecord(kind, recordId, record) }
      const image = attachments(record).find((item) => item.fileToken === token)
      if (!image || !readImage) return error(404, '图片不存在或无权查看。')
      const result = await readImage(kind, recordId, image.source, identity)
      return { status: 200, buffer: result.buffer, contentType: result.contentType }
    } catch (cause) {
      const status = Number(cause?.statusCode)
      return error([401, 403, 404, 410].includes(status) ? status : 502, [401, 403].includes(status) ? '当前身份没有旧记录查看权限。' : '旧资料暂时无法读取。')
    }
  }
}
module.exports = { createLegacyRecordBridge, PREFIX }
