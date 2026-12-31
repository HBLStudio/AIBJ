import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { feishuBitableRecordUrl } from './feishu-sync-events.js'
import {
  getQuoteByIdOrFeishu,
  quoteRowFromDb,
} from './quote-store.js'
import { listReferenceTable, resolveRecognitionDetails, type ReferenceColumnFilter } from './quote-reference.js'
import { parseReferenceCascadeFilters, parseReferenceColumnFilters } from './reference-filters.js'
import { getSessionUser } from './feishu-auth.js'
import { loadReferenceTableView, mergeReferenceTableColumns } from './reference-table-views.js'
import { getQuoteScope, quoteBelongsToScope, quoteCanWrite, quoteCanCopy, quoteCanDelete, quoteCanEditImages, quoteCanEditMaterialStyle, quoteCanReplaceCadImages, quoteCanSelectKGoldPlainChain, quoteWorkflowScope } from './quote-access.js'
import { normalizeStoredCalculation, parseStoredCalculation, validateQuoteCalculationInputs } from '../../shared/quote-calculation.js'
import { resolveQuotePricing } from './quote-pricing.js'
import { quoteCastingWeightValue, readQuoteCastingWeight, setQuoteCastingWeight } from '../../shared/quote-casting-weight.js'
import { quoteProductFieldValue } from '../../shared/quote-product-fields.js'
import { registerQuoteCreateRoute } from './quote-create-routes.js'
import { registerPreRecognitionRoutes } from './pre-recognition-routes.js'
import { productDetailSchema, productDetailValidationMessage, type ProductDetailUpdate } from './quote-product-policy.js'
import { registerQuoteSyncDraftRoutes } from './quote-sync-draft-routes.js'
import { parseQuotePayload } from './quote-payload.js'
import { enqueueQuoteApprovedUpdatedNotification } from './quote-approved-updated-notifications.js'
import { enqueueQuoteProductUpdate, insertQuoteSaveRecord } from './quote-save-records.js'
import { applyKGoldPlainChainCatalogSelection } from './quote-product-catalog.js'
import { isKGoldPlainChainCatalogProduct } from './k-gold-plain-chain-match.js'
import { quoteResponseForScope } from './quote-supplier-visibility.js'

export { syncRowsForScope } from './quote-sync-utils.js'

export { buildQuoteStatusWheres, parseQuoteColumnFilters, parseQuoteListViewQuery, parseQuoteSearchTerms } from './quote-list-query.js'

export async function registerQuoteRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  await registerQuoteCreateRoute(app, config, pool)
  await registerPreRecognitionRoutes(app, config, pool)

  app.get<{ Params: { recordId: string } }>('/api/quotes/:recordId', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const scope = await getQuoteScope(pool, session)
      const row = await getQuoteByIdOrFeishu(pool, request.params.recordId)
      if (!row) return reply.code(404).send({ error: 'quote_not_found' })
      if (!await quoteBelongsToScope(pool, scope, row)) return reply.code(404).send({ error: 'quote_not_found' })
      const mapped = quoteRowFromDb(row)
      const calculationResult = await pool.query<{ inputs: unknown; result_amount: string }>(
        'SELECT inputs, result_amount FROM quote_calculations WHERE quote_id = $1 ORDER BY version DESC, created_at DESC LIMIT 1',
        [row.id],
      )
      const stored = calculationResult.rows[0]
      const parsedCalculation = parseStoredCalculation(stored?.inputs)
      const calculation = parsedCalculation
        ? normalizeStoredCalculation(mapped.material, { ...parsedCalculation, result: Number(stored?.result_amount) || 0 })
        : undefined
      const currentWeight = readQuoteCastingWeight(parseQuotePayload(row.payload).fields) ?? 0
      const pricedWeight = parsedCalculation ? readQuoteCastingWeight(parsedCalculation.inputs.fields) ?? 0 : null
      const canEdit = await quoteCanWrite(pool, scope, row)
      return quoteResponseForScope({
        ...mapped,
        bitableRecordUrl: feishuBitableRecordUrl(config.FEISHU_QUOTE_BASE_TOKEN, config.FEISHU_QUOTE_TABLE_ID, mapped.feishuRecordId),
        canEdit,
        canAccessForWorkflow: await quoteBelongsToScope(pool, quoteWorkflowScope(scope), row),
        canEditForWorkflow: await quoteCanWrite(pool, quoteWorkflowScope(scope), row),
        hasWorkspaceEditor: Boolean(scope.hasWorkspaceEditor),
        canEditImages: canEdit && quoteCanEditImages(row, scope),
        canEditCadImages: await quoteCanReplaceCadImages(pool, session, row),
        canCopy: quoteCanCopy(scope, row),
        canDelete: quoteCanDelete(scope, row),
        recognitionDetails: await resolveRecognitionDetails(pool, mapped.recognitionResult, mapped.material, mapped.style),
        pricingWeightMismatch: pricedWeight !== null && currentWeight !== pricedWeight ? { current: currentWeight, priced: pricedWeight } : null,
        ...(calculation ? { calculation } : {}),
      }, scope)
    } catch (error) {
      request.log.error({ err: error, quoteId: request.params.recordId }, 'Quote detail load failed')
      return reply.code(503).send({ error: 'quote_detail_load_failed', requestId: request.id })
    }
  })

  registerQuoteSyncDraftRoutes(app, config, pool)

  app.post<{ Params: { recordId: string } }>('/api/quotes/:recordId/recognition-view', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!quote || !await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    if (quoteRowFromDb(quote).recognitionStatus !== '识别成功') return { viewed: false }
    await pool.query(
      `INSERT INTO quote_recognition_views (quote_id, viewer_union_id)
       VALUES ($1, $2)
       ON CONFLICT (quote_id, viewer_union_id) DO NOTHING`,
      [quote.id, session.unionId],
    )
    return { viewed: true }
  })

  app.patch<{ Params: { recordId: string }; Body: ProductDetailUpdate }>('/api/quotes/:recordId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const parsedBody = productDetailSchema.safeParse(request.body ?? {})
    if (!parsedBody.success) {
      request.log.warn({ quoteId: request.params.recordId, issues: parsedBody.error.issues.map(({ code, path }) => ({ code, path })) }, 'Quote product fields rejected')
      return reply.code(400).send({ error: 'quote_field_invalid', details: productDetailValidationMessage(parsedBody.error), requestId: request.id })
    }
    const requested = parsedBody.data
    const catalogBusinessId = requested.kGoldPlainChainBusinessId?.trim() ?? ''
    const editableKeys = ['description', 'specification', 'qualityRequirement', 'castingWeight', 'customer', 'sku', 'material', 'style'] as const
    const changedKeys = editableKeys.filter((key) => key in requested)
    if (!changedKeys.length && !catalogBusinessId) return reply.code(400).send({ error: 'quote_fields_required' })
    const updates = Object.fromEntries(changedKeys.map((key) => [key, requested[key]!.trim()])) as Record<typeof changedKeys[number], string>
    if ('description' in updates && !updates.description) return reply.code(400).send({ error: 'description_required' })
    const quote = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!quote) return reply.code(404).send({ error: 'quote_not_found' })
    let scope = await getQuoteScope(pool, session)
    if (!await quoteBelongsToScope(pool, scope, quote)) return reply.code(404).send({ error: 'quote_not_found' })
    if (!await quoteCanWrite(pool, scope, quote)) return reply.code(403).send({ error: 'quote_read_only' })
    if (('material' in updates || 'style' in updates) && !quoteCanEditMaterialStyle(scope)) return reply.code(403).send({ error: 'quote_material_style_forbidden' })
    if (catalogBusinessId && !quoteCanSelectKGoldPlainChain(scope)) return reply.code(403).send({ error: 'k_gold_plain_chain_forbidden' })
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      // Lock and re-read the quote before merging fields so concurrent saves receive distinct versions.
      const locked = await client.query<{ status: string; payload: unknown; version: number }>(
        'SELECT status, payload, version FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [quote.id],
      )
      if (!locked.rowCount) throw new Error('quote_not_found')
      scope = await getQuoteScope(client, session)
      const lockedQuote = { ...quote, status: locked.rows[0]!.status, payload: locked.rows[0]!.payload, version: locked.rows[0]!.version }
      if (!await quoteBelongsToScope(client, scope, lockedQuote)) throw new Error('quote_not_found')
      if (!await quoteCanWrite(client, scope, lockedQuote)) throw new Error('quote_read_only')
      if (('material' in updates || 'style' in updates) && !quoteCanEditMaterialStyle(scope)) throw new Error('quote_material_style_forbidden')
      if (catalogBusinessId && !quoteCanSelectKGoldPlainChain(scope)) throw new Error('k_gold_plain_chain_forbidden')
      const payload = parseQuotePayload(locked.rows[0]!.payload)
      const fields = { ...payload.fields }
      const before = {
        ...(updates.description !== undefined ? { 产品描述: fields.产品描述 ?? '' } : {}),
        ...(updates.customer !== undefined ? { 客户名称: fields.客户名称 ?? '' } : {}),
        ...(updates.sku !== undefined ? { SKU: fields.SKU ?? '' } : {}),
        ...(updates.material !== undefined ? { 材质: fields.材质 ?? '' } : {}),
        ...(updates.style !== undefined ? { 款式: fields.款式 ?? '' } : {}),
      } as Record<string, unknown>
      if (updates.description !== undefined) fields.产品描述 = updates.description
      if (updates.customer !== undefined) fields.客户名称 = updates.customer
      if (updates.sku !== undefined) fields.SKU = updates.sku
      if (updates.material !== undefined) fields.材质 = updates.material
      if (updates.style !== undefined) fields.款式 = updates.style
      if (updates.specification !== undefined || updates.qualityRequirement !== undefined) {
        Object.assign(before, {
          ...(updates.specification !== undefined ? { 规格: quoteProductFieldValue(fields, '规格') ?? '' } : {}),
          ...(updates.qualityRequirement !== undefined ? { 品质要求: quoteProductFieldValue(fields, '品质要求') ?? '' } : {}),
        })
        if (updates.specification !== undefined) fields.规格 = updates.specification
        if (updates.qualityRequirement !== undefined) fields.品质要求 = updates.qualityRequirement
      }
      if (updates.castingWeight !== undefined) {
        before.倒模重量 = quoteCastingWeightValue(fields) ?? ''
        setQuoteCastingWeight(fields, updates.castingWeight)
      }
      if (catalogBusinessId) {
        if (!isKGoldPlainChainCatalogProduct({ material: String(fields.材质 ?? ''), style: String(fields.款式 ?? '') })) {
          throw new Error('k_gold_plain_chain_not_eligible')
        }
        const snapshot = await applyKGoldPlainChainCatalogSelection(client, fields, catalogBusinessId, updates.castingWeight)
        if (updates.sku === undefined) fields.SKU = snapshot.sku
      }
      const version = Number(locked.rows[0]!.version ?? 1) + 1
      fields.本地版本 = version
      payload.fields = fields
      const pricing = await resolveQuotePricing(client, { ...lockedQuote, payload, version })
      const validationError = validateQuoteCalculationInputs(String(fields.材质 ?? ''), pricing.calculation.inputs.fields, pricing.calculation.inputs.rows)
      if (validationError) throw new Error(validationError)
      await client.query(
        `UPDATE quotes SET payload = $2, version = $3, updated_at = now(), sync_status = 'pending' WHERE id = $1 AND deleted_at IS NULL`,
        [quote.id, payload, version],
      )
      const calculation = pricing.calculation
      await client.query(
        `INSERT INTO quote_calculations (quote_id, version, result_amount, inputs, rule_version)
         VALUES ($1, $2, $3, $4, $5)`,
        [quote.id, version, calculation.result.toFixed(2), calculation, calculation.ruleVersion],
      )
      await client.query('UPDATE quotes SET final_amount = $2 WHERE id = $1', [quote.id, calculation.result.toFixed(2)])
      await client.query('INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, $2, $3)', [quote.id, version, payload])
      await client.query(
        `INSERT INTO audit_logs (id, actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
         VALUES (gen_random_uuid(), $1, $2, 'quote.product.update', 'quote', $3, $4, $5, 'web')`,
        [session.userId, session.actingAsRole ?? null, quote.id, before, { ...Object.fromEntries(changedKeys.map((key) => [key, updates[key]])), ...(catalogBusinessId ? { kGoldPlainChainBusinessId: catalogBusinessId } : {}), version }],
      )
      await insertQuoteSaveRecord(client, {
        quoteId: quote.id,
        actorId: session.userId,
        action: 'quote.product.save',
        version,
        beforeValue: before,
        afterValue: updates,
      })
      await enqueueQuoteProductUpdate(client, { quoteId: quote.id, version })
      await enqueueQuoteApprovedUpdatedNotification(client, config, {
        quoteId: quote.id,
        status: lockedQuote.status,
        version,
        feishuRecordId: quote.feishu_record_id,
        salespersonUnionId: quote.salesperson_union_id,
        operatorUnionId: session.unionId,
        operatorName: session.name,
      })
      await client.query('SELECT pg_notify($1, $2)', ['aibj_quote_updated', JSON.stringify({ recordId: quote.feishu_record_id ?? quote.id, localId: quote.id, action: 'product_updated' })])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      request.log.error({ err: error, quoteId: quote.id }, 'Quote product update failed')
      const code = error instanceof Error ? error.message : ''
      if (code === 'quote_not_found') return reply.code(404).send({ error: code })
      if (code === 'quote_read_only') return reply.code(403).send({ error: code })
      if (code === 'quote_material_style_forbidden' || code === 'k_gold_plain_chain_forbidden') return reply.code(403).send({ error: code })
      if (code === 'k_gold_plain_chain_not_found') return reply.code(404).send({ error: code })
      if (code === 'k_gold_plain_chain_not_eligible') return reply.code(409).send({ error: code })
      if (code === 'quote_stone_weight_required' || code === 'quote_casting_weight_invalid') return reply.code(400).send({ error: code })
      return reply.code(500).send({ error: 'quote_product_update_failed' })
    } finally {
      client.release()
    }
    const updated = await getQuoteByIdOrFeishu(pool, quote.id)
    if (!updated) return reply.code(404).send({ error: 'quote_not_found' })
    const mapped = quoteRowFromDb(updated)
    const calculationResult = await pool.query<{ inputs: unknown; result_amount: string }>('SELECT inputs, result_amount FROM quote_calculations WHERE quote_id = $1 ORDER BY version DESC, created_at DESC LIMIT 1', [updated.id])
    const storedCalculation = calculationResult.rows[0]
    const parsedCalculation = parseStoredCalculation(storedCalculation?.inputs)
    const calculation = parsedCalculation
      ? { ...parsedCalculation, result: Number(storedCalculation?.result_amount) || 0 }
      : undefined
    const canEdit = await quoteCanWrite(pool, scope, updated)
    return quoteResponseForScope({ ...mapped, canEdit, canAccessForWorkflow: await quoteBelongsToScope(pool, quoteWorkflowScope(scope), updated), canEditForWorkflow: await quoteCanWrite(pool, quoteWorkflowScope(scope), updated), hasWorkspaceEditor: Boolean(scope.hasWorkspaceEditor), canEditImages: canEdit && quoteCanEditImages(updated, scope), canEditCadImages: await quoteCanReplaceCadImages(pool, session, updated), canCopy: quoteCanCopy(scope, updated), canDelete: quoteCanDelete(scope, updated), recognitionDetails: await resolveRecognitionDetails(pool, mapped.recognitionResult, mapped.material, mapped.style), ...(calculation ? { calculation } : {}) }, scope)
  })

  app.get<{ Params: { recordId: string } }>('/api/quotes/:recordId/recognition', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    const row = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!row) return reply.code(404).send({ error: 'quote_not_found' })
    if (!await quoteBelongsToScope(pool, scope, row)) return reply.code(404).send({ error: 'quote_not_found' })
    const mapped = quoteRowFromDb(row)
    return {
      recordId: mapped.feishuRecordId ?? mapped.localId,
      status: mapped.recognitionStatus,
      startedAt: mapped.recognitionStartedAt,
      completedAt: mapped.recognitionCompletedAt,
      result: mapped.recognitionResult,
      details: await resolveRecognitionDetails(pool, mapped.recognitionResult, mapped.material, mapped.style),
    }
  })

  app.get<{ Params: { recordId: string; componentKey: string }; Querystring: { page?: string; pageSize?: string; search?: string; field?: string; value?: string; filters?: string; columnFilters?: string; sortField?: string; sortDirection?: string; previewMaterial?: string; previewStyle?: string } }>('/api/quotes/:recordId/references/:componentKey', async (request, reply) => {
    try {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const scope = await getQuoteScope(pool, session)
    const row = await getQuoteByIdOrFeishu(pool, request.params.recordId)
    if (!row) return reply.code(404).send({ error: 'quote_not_found' })
    if (!await quoteBelongsToScope(pool, scope, row)) return reply.code(404).send({ error: 'quote_not_found' })
    const mapped = quoteRowFromDb(row)
    const material = request.query.previewMaterial?.trim()
      ? request.query.previewMaterial.trim().slice(0, 100)
      : mapped.material
    const style = request.query.previewStyle?.trim()
      ? request.query.previewStyle.trim().slice(0, 100)
      : mapped.style
    const parsedCascadeFilters = parseReferenceCascadeFilters(request.query.filters)
    if (request.query.filters !== undefined && !parsedCascadeFilters) return reply.code(400).send({ error: 'invalid_reference_filters' })
    const cascadeFilters = parsedCascadeFilters?.length ? parsedCascadeFilters : undefined
    const parsedColumnFilters = parseReferenceColumnFilters(request.query.columnFilters)
    if (request.query.columnFilters !== undefined && !parsedColumnFilters) return reply.code(400).send({ error: 'invalid_reference_column_filters' })
    const columnFilters: ReferenceColumnFilter[] | undefined = parsedColumnFilters?.length ? parsedColumnFilters : undefined
    const sortDirection = request.query.sortDirection === 'desc' ? 'desc' : 'asc'
    const componentKey = (() => {
      const raw = request.params.componentKey
      try { return decodeURIComponent(raw) } catch { return raw }
    })()
    const table = await listReferenceTable(
      pool,
      componentKey,
      Number.parseInt(request.query.page ?? '1', 10),
      Number.parseInt(request.query.pageSize ?? '50', 10),
      material,
      request.query.search,
      style,
      request.query.field,
      request.query.value,
      cascadeFilters,
      columnFilters,
      request.query.sortField,
      sortDirection,
    )
    if (!table) return reply.code(404).send({ error: 'reference_component_not_found' })
    const view = mergeReferenceTableColumns(table.availableColumns, await loadReferenceTableView(pool, table.category))
    return {
      ...table,
      columns: view.columnOrder.filter((column) => !view.hiddenColumns.includes(column)),
      availableColumns: view.columnOrder,
      hiddenColumns: view.hiddenColumns,
    }
    } catch (error) {
      request.log.error({ err: error, quoteId: request.params.recordId, componentKey: request.params.componentKey }, 'Reference table load failed')
      return reply.code(503).send({ error: 'reference_table_load_failed', requestId: request.id })
    }
  })
}
