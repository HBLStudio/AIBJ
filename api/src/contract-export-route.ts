import type { FastifyInstance, RouteHandlerMethod } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { contractExportDenial, type ContractFileOperation } from '../../shared/contract-export-access.js'
import { getSessionUser } from './feishu-auth.js'
import { getContractWorkspaceRoles } from './labor-workspace-access.js'
import { contractJobRoles, loadVisibleContractRows, resolveContractRowsByRequestIds } from './contract-access.js'
import { hasPolicyAction } from './permission-policies.js'
import { ContractExportError, exportSupplierContracts, parseContractExportBody, parseContractIssueBody } from './contract-export.js'
import { CONTRACT_EXPORT_XLSX_TYPE } from './contract-export-records.js'
import { issueImageReviewInput, loadContractIssueImageReviews } from './contract-issue-images.js'
import { loadCollaborationContractData } from './supplier-collaboration-outbox.js'
import { previewCollaborationReviewImage } from './supplier-collaboration-versioned-images.js'

export async function registerContractExportRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  const contractFileHandler = (operation: ContractFileOperation): RouteHandlerMethod => async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!await hasPolicyAction(pool, session, 'contract', 'contract.export')) return reply.code(403).send({ error: 'contract_export_forbidden' })
    if (!session.userId) return reply.code(401).send({ error: 'unauthenticated' })
    let parsed: {
      recordIds: string[]
      imagePolicy?: 'approved' | 'pending' | 'none'
      imageApprovals?: Record<string, Array<{ attachmentId: string; sourceDigest: string }>>
    }
    try {
      parsed = operation === 'issue'
        ? parseContractIssueBody(request.body)
        : { recordIds: parseContractExportBody(request.body) }
    } catch (error) {
      const failure = error instanceof ContractExportError ? error : new ContractExportError('contract_export_empty', 400)
      return reply.code(failure.status).send({ error: failure.message, requestId: request.id })
    }
    try {
      const result = await exportSupplierContracts(pool, config, {
        operation,
        recordIds: parsed.recordIds,
        roles,
        unionId: session.unionId,
        userId: session.userId,
        actingAsRole: session.actingAsRole,
        imagePolicy: parsed.imagePolicy,
        imageApprovals: parsed.imageApprovals,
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

  app.post('/api/supplier-contracts/issue-image-review', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    if (!session.userId) return reply.code(401).send({ error: 'unauthenticated' })
    const roles = await getContractWorkspaceRoles(pool, session)
    if (!await hasPolicyAction(pool, session, 'contract', 'contract.export')) {
      return reply.code(403).send({ error: 'contract_export_forbidden' })
    }
    try {
      const recordIds = parseContractExportBody(request.body)
      return await loadContractIssueImageReviews(pool, config, { recordIds, roles, unionId: session.unionId })
    } catch (error) {
      const failure = error instanceof ContractExportError
        ? error
        : new ContractExportError('contract_export_failed', 500, { cause: error })
      request.log.error({ err: error }, 'Contract issue image review failed')
      return reply.code(failure.status).send({ error: failure.message, requestId: request.id })
    }
  })

  app.get<{ Params: { contractId: string; attachmentId: string }; Querystring: { sourceDigest?: string } }>(
    '/api/supplier-contracts/:contractId/issue-image/:attachmentId',
    async (request, reply) => {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool || !session.userId) return reply.code(503).send({ error: 'database_not_configured' })
      const roles = await getContractWorkspaceRoles(pool, session)
      if (!await hasPolicyAction(pool, session, 'contract', 'contract.export')) {
        return reply.code(403).send({ error: 'contract_export_forbidden' })
      }
      const sourceDigest = z.string().regex(/^[a-f0-9]{64}$/).safeParse(request.query.sourceDigest)
      if (!sourceDigest.success || !z.string().uuid().safeParse(request.params.contractId).success) {
        return reply.code(404).send({ error: 'attachment_not_found' })
      }
      const visible = await loadVisibleContractRows(pool, [request.params.contractId], contractJobRoles(roles) as never, session.unionId)
      const resolved = resolveContractRowsByRequestIds(visible, [request.params.contractId])
      if (!resolved || contractExportDenial(resolved[0]!.labor_status, resolved[0]!.contract_status, 'issue')) {
        return reply.code(404).send({ error: 'attachment_not_found' })
      }
      const loaded = await loadCollaborationContractData(pool, request.params.contractId, true)
      if (!loaded) return reply.code(404).send({ error: 'attachment_not_found' })
      const preview = await previewCollaborationReviewImage(
        pool,
        config,
        issueImageReviewInput(loaded),
        request.params.attachmentId,
        sourceDigest.data,
      )
      if (!preview) return reply.code(404).send({ error: 'attachment_not_found' })
      return reply
        .header('content-type', preview.type)
        .header('cache-control', 'private, no-store')
        .send(preview.content)
    },
  )
}
