import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { registerQuoteSyncCandidateRoutes } from './quote-sync-candidate-routes.js'
import { registerQuoteSyncCreateRoutes } from './quote-sync-create-routes.js'
import { registerQuoteSyncApplyRoutes } from './quote-sync-apply-routes.js'

export { readSyncDraftCreationIdempotencyKey } from './quote-sync-create-routes.js'

export function registerQuoteSyncDraftRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  registerQuoteSyncCandidateRoutes(app, config, pool)
  registerQuoteSyncCreateRoutes(app, config, pool)
  registerQuoteSyncApplyRoutes(app, config, pool)
}
