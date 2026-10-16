import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { listSystemSettings, setIntegerSystemSetting, systemSettingDefinition } from './system-settings.js'

const putBodySchema = z.object({
  key: z.string().trim().min(1).max(80),
  value: z.number().int(),
})

export async function registerAdminSettingsRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/admin/settings', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    if (!pool) return reply.code(503).send({ error: 'admin_settings_unavailable', requestId: request.id })
    try {
      const settings = await listSystemSettings(pool)
      return { settings }
    } catch (error) {
      request.log.error({ err: error }, 'Admin settings list failed')
      return reply.code(503).send({ error: 'admin_settings_unavailable', requestId: request.id })
    }
  })

  app.put('/api/admin/settings', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    if (!pool) return reply.code(503).send({ error: 'admin_settings_unavailable', requestId: request.id })
    const parsed = putBodySchema.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: 'admin_setting_invalid' })
    const definition = systemSettingDefinition(parsed.data.key)
    if (!definition) return reply.code(400).send({ error: 'admin_setting_unknown' })
    if (parsed.data.value < definition.min || parsed.data.value > definition.max) {
      return reply.code(400).send({ error: 'admin_setting_invalid' })
    }
    try {
      const value = await setIntegerSystemSetting(pool, {
        key: parsed.data.key,
        value: parsed.data.value,
        actorUserId: access.session?.userId ?? null,
      })
      const settings = await listSystemSettings(pool)
      return { ok: true, value, settings }
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      if (code === 'admin_setting_unknown' || code === 'admin_setting_invalid') {
        return reply.code(400).send({ error: code })
      }
      request.log.error({ err: error }, 'Admin settings save failed')
      return reply.code(503).send({ error: 'admin_setting_save_failed', requestId: request.id })
    }
  })
}
