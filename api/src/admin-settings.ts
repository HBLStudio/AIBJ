import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { progressConfigured } from './production-progress-schedule.js'
import { listSystemSettings, setIntegerSystemSetting, systemSettingDefinition } from './system-settings.js'

const putBodySchema = z.object({
  key: z.string().trim().min(1).max(80),
  value: z.number().int(),
})

function countJsonArrayEntries(raw: string | undefined) {
  if (!raw?.trim()) return 0
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.length : 0
  } catch {
    return 0
  }
}

function buildSystemOverview(config: AppConfig) {
  const collaborationConfigured = Boolean(
    config.SUPPLIER_COLLABORATION_ENV
      && config.SUPPLIER_COLLABORATION_KEY_ID
      && config.SUPPLIER_COLLABORATION_SECRET,
  )
  return {
    releaseId: config.AIBJ_RELEASE_ID ?? null,
    nodeVersion: process.version,
    diskRetentionDays: 14,
    supplierCollaboration: {
      configured: collaborationConfigured,
      env: config.SUPPLIER_COLLABORATION_ENV ?? null,
      dataScope: config.SUPPLIER_COLLABORATION_DATA_SCOPE ?? null,
      versionedSnapshot: config.SUPPLIER_COLLABORATION_SNAPSHOT_V2 === 'true',
      hasTargetUrl: Boolean(config.SUPPLIER_COLLABORATION_BASE_URL),
    },
    productionProgress: {
      enabled: progressConfigured(config),
      flagEnabled: Boolean(config.PRODUCTION_PROGRESS_ENABLED),
      hasChatId: Boolean(config.FEISHU_PRODUCTION_PROGRESS_CHAT_ID),
      requirementsSource: config.PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE,
    },
    publicApi: {
      tokenCount: countJsonArrayEntries(config.PUBLIC_QUOTE_API_TOKENS),
      projectOwnerGrantCount: countJsonArrayEntries(config.PUBLIC_PROJECT_OWNER_GRANTS),
    },
    feishu: {
      oauthConfigured: Boolean(config.FEISHU_APP_ID && config.FEISHU_APP_SECRET && config.FEISHU_OAUTH_REDIRECT_URI),
      eventSubscriptionConfigured: Boolean(config.FEISHU_EVENT_VERIFICATION_TOKEN || config.FEISHU_EVENT_ENCRYPT_KEY),
    },
  }
}

export async function registerAdminSettingsRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/admin/settings', async (request, reply) => {
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    if (!pool) return reply.code(503).send({ error: 'admin_settings_unavailable', requestId: request.id })
    try {
      const settings = await listSystemSettings(pool)
      return { settings, overview: buildSystemOverview(config) }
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
      return { ok: true, value, settings, overview: buildSystemOverview(config) }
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
