import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { registerAdminExportRoutes } from './admin-exports.js'
import { registerAdminLogsRoutes } from './admin-logs.js'
import { registerAdminLookupRoutes } from './admin-lookup.js'
import { registerAdminMetricsRoutes } from './admin-metrics.js'
import { registerAdminPeopleRoutes } from './admin-people.js'
import { registerAdminRecordTimelineRoutes } from './admin-record-timeline.js'
import { registerAdminScheduledTaskRoutes } from './admin-scheduled-tasks.js'
import { registerAdminSettingsRoutes } from './admin-settings.js'
import { registerContactSyncRoutes } from './contact-sync.js'

export async function registerAdminRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerAdminPeopleRoutes(app, config, pool)
  await registerContactSyncRoutes(app, config, pool)
  await registerAdminMetricsRoutes(app, config, pool)
  await registerAdminLookupRoutes(app, config, pool)
  await registerAdminRecordTimelineRoutes(app, config, pool)
  await registerAdminExportRoutes(app, config, pool)
  await registerAdminLogsRoutes(app, config, pool)
  await registerAdminScheduledTaskRoutes(app, config, pool)
  await registerAdminSettingsRoutes(app, config, pool)
}
