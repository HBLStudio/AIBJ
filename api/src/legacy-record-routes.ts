import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { LegacyRecordKind } from '../../shared/legacy-record-view.js'
import { getSessionUser } from './feishu-auth.js'
import { canReadLegacyRecord, legacyReadRole } from './legacy-record-access.js'
import { LegacyRecordError, readLegacyImage, readLegacyRecord } from './legacy-record-client.js'

type Params = { kind: string; recordId: string; fileToken?: string }
type Dependencies = { readRecord?: typeof readLegacyRecord; readImage?: typeof readLegacyImage }
export async function registerLegacyRecordRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null, dependencies: Dependencies = {}) {
  for (const path of ['/api/legacy-records/:kind/:recordId', '/api/legacy-records/:kind/:recordId/images/:fileToken']) {
    app.get<{ Params: Params }>(path, async (request, reply) => {
      reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff')
      const { kind, recordId, fileToken } = request.params
      if (!['quote', 'labor'].includes(kind) || !/^rec[a-zA-Z0-9]{1,197}$/.test(recordId)
        || fileToken !== undefined && !/^[a-zA-Z0-9_-]{1,500}$/.test(fileToken)) return reply.code(404).send({ error: '旧记录不存在。' })
      if (!pool) return reply.code(503).send({ error: '资料服务暂时不可用，请稍后重试。' })
      try {
        const session = await getSessionUser(request, config, pool)
        if (!session) return reply.code(401).send({ error: '新系统登录已失效，请回到原页面重新登录后重试。' })
        const type = kind as LegacyRecordKind
        const access = await canReadLegacyRecord(pool, type, recordId, session)
        if (access !== 'allowed') return reply.code(access === 'forbidden' ? 403 : 404).send({ error: '这条旧记录不存在、已删除，或当前身份无权查看。' })
        const role = await legacyReadRole(pool, type, session)
        if (!role) return reply.code(403).send({ error: '当前身份没有旧记录查看权限。' })
        const identity = { unionId: session.unionId, name: session.name, role }
        const result = fileToken === undefined
          ? await (dependencies.readRecord ?? readLegacyRecord)(config, type, recordId, identity)
          : await (dependencies.readImage ?? readLegacyImage)(config, type, recordId, fileToken, identity)
        // Permission and login may change while the old server is responding.
        const current = await getSessionUser(request, config, pool)
        if (!current || current.unionId !== session.unionId || current.actingAsRole !== session.actingAsRole) return reply.code(401).send({ error: '当前登录或工作身份已变化，请重新打开旧记录。' })
        if (await canReadLegacyRecord(pool, type, recordId, current) !== 'allowed'
          || await legacyReadRole(pool, type, current) !== role) return reply.code(403).send({ error: '当前身份已不能查看这条旧记录。' })
        if ('buffer' in result) return reply.type(result.contentType).send(result.buffer)
        return result
      } catch (error) {
        if (error instanceof LegacyRecordError) return reply.code(error.status).send({ error: error.message })
        // Do not serialize upstream assertions or underlying provider credentials.
        request.log.warn({ recordId, kind, requestId: request.id }, 'Legacy record view unavailable')
        return reply.code(503).send({ error: '旧资料暂时无法读取，请稍后重试。' })
      }
    })
  }
}
