import type { FastifyInstance, RouteHandlerMethod } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { ContractFileOperation } from '../../shared/contract-export-access.js'
import { getSessionUser } from './feishu-auth.js'
import { getContractWorkspaceRoles } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { ContractExportError, exportSupplierContracts, parseContractExportBody } from './contract-export.js'
import { CONTRACT_EXPORT_XLSX_TYPE } from './contract-export-records.js'

export async function registerContractExportRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const contractFileHandler = (operation: ContractFileOperation): RouteHandlerMethod => async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!await hasPolicyAction(pool, session, 'contract', 'contract.export')) return reply.code(403).send({ error: 'contract_export_forbidden' })
    if (!session.userId) return reply.code(401).send({ error: 'unauthenticated' })
    let recordIds: string[]
    try {
      recordIds = parseContractExportBody(request.body)
    } catch (error) {
      const failure = error instanceof ContractExportError ? error : new ContractExportError('contract_export_empty', 400)
      return reply.code(failure.status).send({ error: failure.message, requestId: request.id })
    }
    try {
      const result = await exportSupplierContracts(pool, config, {
        operation,
        recordIds,
        roles,
        unionId: session.unionId,
        userId: session.userId,
        actingAsRole: session.actingAsRole,
      })
      return reply
        .type(CONTRACT_EXPORT_XLSX_TYPE)
        .header('cache-control', 'private, no-store')
        .header('content-disposition', `attachment; filename="supplier-contract.xlsx"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`)
        .send(result.buffer)
    } catch (error) {
      const failure = error instanceof ContractExportError
        ? error
        : new ContractExportError(
          error instanceof Error && [
            'contract_template_missing',
            'purchase_template_missing',
            'contract_export_empty',
            'purchase_template_unsupported',
          ].includes(error.message)
            ? error.message
            : 'contract_export_failed',
          error instanceof Error && (error.message === 'contract_export_empty'
            || error.message === 'purchase_template_unsupported') ? 400 : 500,
        )
      request.log.error({ err: error }, 'Contract export failed')
      return reply.code(failure.status).send({ error: failure.message, requestId: request.id })
    }
  }
  app.post('/api/supplier-contracts/export', contractFileHandler('export'))
  app.post('/api/supplier-contracts/export-file', contractFileHandler('export'))
  app.post('/api/supplier-contracts/issue', contractFileHandler('issue'))
}
