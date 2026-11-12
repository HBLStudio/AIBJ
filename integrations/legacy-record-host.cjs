const { createHash } = require('node:crypto')
const { createLegacyRecordBridge, PREFIX } = require('./legacy-record-bridge.cjs')
const ROLES = { super_admin: '超级管理员', boss: '老板', sales: '业务员', quoter: '报价员', design_dev: '报价员', purchaser: '采购员', labor_fee_reader: '确认工费只读' }

// Loaded by a minimal old-server hook. The implementation and its tests belong to AIBJ.
function createLegacyRecordHost(hooks) {
  async function context(identity) {
    const requested = ROLES[identity.role]
    if (requested === undefined) throw Object.assign(new Error('role_not_supported'), { statusCode: 403 })
    const configuration = await hooks.loadRoles()
    const roles = hooks.resolveRoles(configuration, identity.unionId, requested)
    if (!roles.activeRole || requested && roles.activeRole !== requested) throw Object.assign(new Error('role_not_allowed'), { statusCode: 403 })
    const token = await hooks.tenantToken()
    const now = Date.now()
    // The temporary identity is never inserted into the old server's login map.
    const session = {
      id: 'aibj-read-' + createHash('sha256').update(identity.unionId + '\n' + roles.activeRole).digest('hex'),
      user: { unionId: identity.unionId, name: identity.name }, activeRole: roles.activeRole,
      roleContextVersion: hooks.roleVersion, createdAt: now, expiresAt: now + 30_000,
      tokenData: { access_token: token, expires_at: now + 30_000 + 60_000 },
    }
    return { session, roles }
  }
  const handle = createLegacyRecordBridge({ secret: hooks.secret,
    readDetail: async (kind, recordId, identity) => {
      const { session, roles } = await context(identity)
      return kind === 'quote'
        ? hooks.readQuote(recordId, session, { roleContext: roles, readFromReadModel: true })
        : hooks.readLabor(recordId, roles, session, { allowReturnedToHandler: true })
    },
    readImage: async (kind, recordId, attachment, identity) => {
      const { session } = await context(identity)
      const url = new URL('http://legacy.invalid/api/upload-preview')
      url.searchParams.set('recordId', recordId)
      url.searchParams.set('recordType', kind === 'labor' ? 'laborFee' : 'quote')
      url.searchParams.set('fileToken', attachment.fileToken)
      url.searchParams.set('fileName', String(attachment.name || 'image'))
      // Only the permission-filtered attachment supplies this context. The old
      // preview validates its provider origin and exact attachment download path.
      const sourceUrl = attachment.url || attachment.tmpUrl
      if (typeof sourceUrl === 'string') url.searchParams.set('sourceUrl', sourceUrl)
      if (typeof attachment.extra === 'string') url.searchParams.set('extra', attachment.extra)
      let status = 500
      let headers = {}
      let buffer
      await hooks.preview({ method: 'GET', headers: {} }, {
        writeHead(code, values) { status = code; headers = values || {} },
        end(value) { buffer = Buffer.isBuffer(value) ? value : Buffer.from(value || '') },
      }, url, session)
      if (status !== 200 || !buffer || buffer.length > 32 * 1024 * 1024) throw Object.assign(new Error('image_unavailable'), { statusCode: status === 200 ? 502 : status })
      return { buffer, contentType: headers['content-type'] || '' }
    },
  })
  return async (req, res, url) => {
    if (!url.pathname.startsWith(PREFIX)) return false
    const result = await handle({ method: req.method, path: url.pathname + url.search, assertion: req.headers['x-aibj-assertion'] })
    res.writeHead(result.status, {
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-type': result.buffer ? result.contentType : 'application/json; charset=utf-8',
    })
    res.end(result.buffer || JSON.stringify(result.body))
    return true
  }
}
module.exports = { createLegacyRecordHost }
