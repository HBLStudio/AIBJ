import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { registerContractExportRoute } from './contract-export-route.js'
import { registerContractExportDownloadRoute } from './contract-export-download.js'
import { registerContractReadRoutes } from './contract-read.js'
import { registerContractFieldSaveRoute } from './contract-field-save.js'
import { registerContractReturnRoutes } from './contract-return.js'
import { registerContractUpdateLaborRoutes } from './contract-update-labor.js'

export async function registerContractRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerContractExportRoute(app, config, pool)
  await registerContractExportDownloadRoute(app, config, pool)
  await registerContractReadRoutes(app, config, pool)
  await registerContractFieldSaveRoute(app, config, pool)
  await registerContractReturnRoutes(app, config, pool)
  await registerContractUpdateLaborRoutes(app, config, pool)
}
