import { loadListFacetCounts } from './list-facet-counts.js'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { applyContractVisibility } from './contract-access.js'
import { contractChangedSql, contractClosedSql, contractUnassignedPurchaserSql } from './contract-list-category.js'
import { contractWorkspaceStatusSql as effectiveContractStatusSql, contractVoidedSql } from './contract-void-status.js'
import { testRecordListSql, testRecordScopeError } from './test-record-scope.js'
import { loadWorkspaceTestTotal } from './workspace-test-record-count.js'
import {
  applyLaborVisibility,
  contractSelect,
  contractBusinessIdJoinSql,
  relatedQuoteBusinessJoinSql,
  CONTRACT_WORKSPACE_VISIBLE_SQL,
  contractStatuses,
  getContractWorkspaceRoles,
  getWorkspaceRoles,
  hasContractWorkspaceAccess,
  hasLaborWorkspaceAccess,
  laborSelect,
  laborBusinessIdJoinSql,
  laborStatuses,
  type LaborQueryRow,
} from './labor-workspace-access.js'
import { mapContractList, mapLaborList, summaryFromContractCounts, summaryFromCounts } from './labor-workspace-map.js'
import { buildStatusWheres, joinColumnFilterSqlConditions, loadSelectColumnFilterFields, parseColumnFilterLogic, parseColumnSortRules } from './list-column-filters.js'
import { loadListSelectionIds, parseIdsOnly, parseIdsPageSize } from './list-select-ids.js'
import { nextListTimeCursor, parseListTimeCursor, withListKeyset } from './list-keyset.js'
import { resolveLaborListPeople } from './labor-list-people.js'
import {
  contractColumnFilterExpressions,
  contractFromSql,
  contractFromSqlFor,
  contractListJoinsSql,
  contractSearchCondition,
  contractSearchRankSql,
  contractSortExpressions,
  laborColumnFilterExpressions,
  laborCategories,
  laborCategorySql,
  laborFromSql,
  laborFromSqlFor,
  laborListJoinsSql,
  laborOrderTypeSql,
  laborListMaterialSql,
  laborListRequirementsSql,
  laborListStyleSql,
  laborPurchaseCostSql,
  laborSearchCondition,
  laborSearchRankSql,
  laborSortExpressions,
  ownerConfirmedAtSql,
  parseContractColumnFilters,
  parseLaborColumnFilters,
  parseListPage,
  parseWorkspaceSearchTerms,
  type WorkspaceListQuery,
} from './labor-list-query.js'
import { isValidWorkspaceSearchScope, normalizeWorkspaceSearchScope } from '../../shared/workspace-search.js'
import { bitableLaborSource, bitableLaborUpdateContractSql, canUpdateBitableLaborAsQuoter } from './labor-bitable-update-access.js'

export async function registerLaborListRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get<{ Querystring: WorkspaceListQuery }>('/api/labor-fee-confirmations', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const roles = await getWorkspaceRoles(pool, session)
      if (!hasLaborWorkspaceAccess(roles)) return reply.code(403).send({ error: 'labor_workspace_forbidden' })
      const scopeError = testRecordScopeError(request.query.scope, session.unionId)
      if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      const status = request.query.status?.trim() ?? ''
      if (status && !laborStatuses.has(status)) return reply.code(400).send({ error: 'invalid_labor_status' })
      const category = request.query.category?.trim() ?? ''
      if (category && !laborCategories.includes(category as typeof laborCategories[number])) return reply.code(400).send({ error: 'invalid_labor_category' })
      const columnFilters = parseLaborColumnFilters(request.query.columnFilters)
      if (!columnFilters) return reply.code(400).send({ error: 'invalid_labor_column_filters' })
      const sortRules = parseColumnSortRules(
        request.query.sortRules,
        request.query.sortField,
        request.query.sortDirection,
        laborSortExpressions,
      )
      if (sortRules === null) return reply.code(400).send({ error: 'invalid_labor_sort_field' })
      const columnFilterLogic = parseColumnFilterLogic(request.query.columnFilterLogic)
      const sortField = sortRules[0]?.field
      const { page, pageSize } = parseListPage(request.query)
      const conditions = ['pq.deleted_at IS NULL', 'l.deleted_at IS NULL', testRecordListSql('pq', request.query.scope)]
      const values: Array<string | number | string[]> = []
      const addValue = (value: string | number | string[]) => { values.push(value); return `$${values.length}` }
      if (!isValidWorkspaceSearchScope('labor', request.query.searchScope)) return reply.code(400).send({ error: 'invalid_search_scope' })
      const searchScope = normalizeWorkspaceSearchScope('labor', request.query.searchScope)
      const searchTerms = parseWorkspaceSearchTerms(request.query.query)
      applyLaborVisibility(conditions, values, roles, session.unionId)
      for (const term of searchTerms) conditions.push(laborSearchCondition(term, addValue, searchScope))
      const categoryConditions = [...conditions]
      const categoryValues: Array<string | number | string[]> = [...values]
      if (category) conditions.push(laborCategorySql[category as typeof laborCategories[number]])
      const facetConditions = [...conditions]
      const facetValues: Array<string | number | string[]> = [...values]
      conditions.push(...joinColumnFilterSqlConditions(columnFilters, laborColumnFilterExpressions, addValue, columnFilterLogic))
      categoryConditions.push(...joinColumnFilterSqlConditions(columnFilters, laborColumnFilterExpressions, (value) => {
        categoryValues.push(value)
        return `$${categoryValues.length}`
      }, columnFilterLogic))
      const categoryWhere = categoryConditions.join(' AND ')
      const { listWhere } = buildStatusWheres(conditions, 'pq.labor_status', status || null, (value) => addValue(value))
      if (parseIdsOnly(request.query.idsOnly)) {
        const idsPageSize = parseIdsPageSize(request.query.idsPageSize)
        if (idsPageSize === null) return reply.code(400).send({ error: 'invalid_ids_page_size' })
        const result = await loadListSelectionIds(pool, {
          idSql: 'l.id::text',
          cursorIdSql: 'l.id',
          fromSql: laborFromSqlFor(listWhere),
          whereSql: listWhere,
          values,
          afterId: request.query.afterId,
          pageSize: idsPageSize,
        })
        if (!result.ok) return reply.code(400).send({ error: result.error })
        return { ids: result.ids, total: result.total, nextAfterId: result.nextAfterId }
      }
      const urgentFirst = !sortField && (status === '老板审核' || !status)
      const baseOrderBy = sortRules.length
        ? sortRules.map((rule) => `${laborSortExpressions[rule.field]} ${rule.direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`).join(', ')
        : urgentFirst
          ? `(l.urgent_at IS NULL) ASC, l.urgent_at DESC, ${laborSortExpressions.updatedAt} DESC NULLS LAST`
          : `${laborSortExpressions.updatedAt} DESC NULLS LAST`
      const cursor = parseListTimeCursor(request.query.afterCreatedAt, request.query.afterId)
      const hasSearchRanking = !sortField && searchTerms.length > 0
      const useKeyset = Boolean(cursor) && !sortField && !urgentFirst && !hasSearchRanking
      const { listWhere: keyedWhere, listValues } = withListKeyset({
        whereSql: listWhere,
        values,
        cursor: useKeyset ? cursor : null,
        timeSql: 'l.updated_at',
        idSql: 'l.id',
      })
      const addListValue = (value: string | number | string[]) => { listValues.push(value); return `$${listValues.length}` }
      let canUpdateLabor = 'false'
      if (await canUpdateBitableLaborAsQuoter(pool, session, roles)) {
        const source = bitableLaborSource(config)
        const base = source ? addListValue(source[0]) : 'NULL'
        const table = source ? addListValue(source[1]) : 'NULL'
        canUpdateLabor = `${bitableLaborUpdateContractSql(base, table, addListValue(session.unionId), session.unionId)} IS NOT NULL`
      }
      const searchRankSql = hasSearchRanking ? laborSearchRankSql(searchTerms, addListValue, searchScope) : null
      const orderBy = searchRankSql ? `(${searchRankSql}) ASC, ${baseOrderBy}` : baseOrderBy
      const offset = useKeyset ? 0 : (page - 1) * pageSize
      listValues.push(pageSize, offset)
      if (status) {
        facetValues.push(status)
        facetConditions.push(`pq.labor_status = $${facetValues.length}`)
      }
      const [rows, counts, columnFilterFields] = await Promise.all([
        pool.query(
          `WITH paged_labors AS (
             SELECT l.id, ROW_NUMBER() OVER (ORDER BY ${orderBy}, l.id DESC) AS _ord
               FROM ${laborFromSqlFor(`${keyedWhere} ${orderBy}`)}
              WHERE ${keyedWhere}
              ORDER BY ${orderBy}, l.id DESC
              LIMIT $${listValues.length - 1} OFFSET $${listValues.length}
           )
           SELECT ${laborSelect},
                  ${canUpdateLabor} AS can_update_bitable_labor,
                  ${laborOrderTypeSql} AS list_order_type,
                  related_quote.payload #> '{fields,业务员}' AS list_salesperson,
                  ${laborPurchaseCostSql} AS purchase_cost,
                  ${laborListMaterialSql} AS list_material,
                  ${laborListStyleSql} AS list_style,
                  ${laborColumnFilterExpressions.supplierNotes.expression} AS list_supplier_notes,
                  ${laborListRequirementsSql} AS list_production_requirements
             FROM labor_fee_confirmations l
             JOIN paged_labors _p ON _p.id = l.id
             ${laborListJoinsSql}
            ${laborBusinessIdJoinSql}
            ${relatedQuoteBusinessJoinSql}
            ORDER BY _p._ord`,
          listValues,
        ),
        loadListFacetCounts(pool, {
          fromSql: laborFromSqlFor(`${categoryWhere} pq.labor_status ${Object.values(laborCategorySql).join(' ')}`), where: categoryWhere, values: categoryValues,
          statusSql: 'pq.labor_status', categories: laborCategorySql, category, status,
        }),
        loadSelectColumnFilterFields(pool, {
          fromSql: laborFromSql,
          fromSqlFor: laborFromSqlFor,
          expressions: laborColumnFilterExpressions,
          columnFilters,
          baseConditions: facetConditions,
          baseValues: facetValues,
          columnFilterLogic,
        }),
      ])
      const { totalResult, allCountResult, summaryResult, categoryResult } = counts
      const total = Number(totalResult.rows[0]?.total ?? 0)
      const records = rows.rows.map((row) => mapLaborList(row))
      await resolveLaborListPeople(pool, records, (error) => {
        request.log.warn({ err: error }, 'Labor list people profile resolution failed')
      })
      const lastRow = rows.rows[0] && rows.rows[rows.rows.length - 1]
      const testTotal = await loadWorkspaceTestTotal(pool, {
        alias: 'pq', unionId: session.unionId, scope: request.query.scope,
        conditions: categoryConditions, values: categoryValues, fromSql: laborFromSqlFor,
      })
      return {
        ...(testTotal === undefined ? {} : { testTotal }),
        records,
        total,
        page,
        pageSize,
        nextCursor: !sortField && !urgentFirst && !searchRankSql
          ? nextListTimeCursor({
            lastTime: lastRow?.updated_at,
            lastId: lastRow?.id,
            page,
            pageSize,
            total,
            rowCount: rows.rows.length,
          })
          : null,
        summary: { ...summaryFromCounts(summaryResult.rows, Number(allCountResult.rows[0]?.total ?? 0)), byCategory: {
          bulk: Number(categoryResult.rows[0]?.bulk ?? 0),
          sample: Number(categoryResult.rows[0]?.sample ?? 0),
          legacy: Number(categoryResult.rows[0]?.legacy ?? 0),
          closed: Number(categoryResult.rows[0]?.closed ?? 0),
        } },
        columnFilterFields,
      }
    } catch (error) {
      request.log.error({ err: error }, 'Labor list request failed')
      return reply.code(503).send({ error: 'labor_list_unavailable', requestId: request.id })
    }
  })

  app.get<{ Querystring: WorkspaceListQuery }>('/api/supplier-contracts', async (request, reply) => {
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
      const roles = await getContractWorkspaceRoles(pool, session)
      if (!hasContractWorkspaceAccess(roles)) return reply.code(403).send({ error: 'contract_workspace_forbidden' })
      const scopeError = testRecordScopeError(request.query.scope, session.unionId)
      if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      const status = request.query.status?.trim() ?? ''
      if (status && !contractStatuses.has(status)) return reply.code(400).send({ error: 'invalid_contract_status' })
      const category = request.query.category?.trim() ?? ''
      if (category && !['changed', 'unassigned-purchaser', 'voided', 'closed'].includes(category)) return reply.code(400).send({ error: 'invalid_contract_category' })
      const canViewUnassignedPurchaser = roles.has('super_admin') || roles.has('workspace_reader') || roles.has('workspace_editor')
      if (category === 'unassigned-purchaser' && !canViewUnassignedPurchaser) return reply.code(403).send({ error: 'contract_unassigned_purchaser_forbidden' })
      const columnFilters = parseContractColumnFilters(request.query.columnFilters)
      if (!columnFilters) return reply.code(400).send({ error: 'invalid_contract_column_filters' })
      const sortRules = parseColumnSortRules(
        request.query.sortRules,
        request.query.sortField,
        request.query.sortDirection,
        contractSortExpressions,
      )
      if (sortRules === null) return reply.code(400).send({ error: 'invalid_contract_sort_field' })
      const columnFilterLogic = parseColumnFilterLogic(request.query.columnFilterLogic)
      const sortField = sortRules[0]?.field
      const { page, pageSize } = parseListPage(request.query)
      const conditions = ['pq.deleted_at IS NULL', 'c.deleted_at IS NULL', CONTRACT_WORKSPACE_VISIBLE_SQL, testRecordListSql('pq', request.query.scope)]
      const values: Array<string | number | string[]> = []
      const addValue = (value: string | number | string[]) => { values.push(value); return `$${values.length}` }
      if (!isValidWorkspaceSearchScope('contract', request.query.searchScope)) return reply.code(400).send({ error: 'invalid_search_scope' })
      const searchScope = normalizeWorkspaceSearchScope('contract', request.query.searchScope)
      const searchTerms = parseWorkspaceSearchTerms(request.query.query)
      applyContractVisibility(conditions, values, roles, session.unionId)
      for (const term of searchTerms) conditions.push(contractSearchCondition(term, addValue, searchScope))
      const facetConditions = [...conditions]
      const facetValues: Array<string | number | string[]> = [...values]
      conditions.push(...joinColumnFilterSqlConditions(columnFilters, contractColumnFilterExpressions, addValue, columnFilterLogic))
      const summaryValues = [...values]
      const summaryConditions = [...conditions]
      const summaryWhere = conditions.join(' AND ')
      if (category === 'changed') {
        conditions.push(contractChangedSql)
        facetConditions.push(contractChangedSql)
      }
      if (category === 'unassigned-purchaser') {
        conditions.push(contractUnassignedPurchaserSql)
        facetConditions.push(contractUnassignedPurchaserSql)
      }
      if (category === 'voided') {
        conditions.push(contractVoidedSql)
        facetConditions.push(contractVoidedSql)
      }
      if (category === 'closed') {
        conditions.push(contractClosedSql)
        facetConditions.push(contractClosedSql)
      }
      const { listWhere } = buildStatusWheres(conditions, effectiveContractStatusSql, status || null, (value) => addValue(value))
      if (parseIdsOnly(request.query.idsOnly)) {
        const idsPageSize = parseIdsPageSize(request.query.idsPageSize)
        if (idsPageSize === null) return reply.code(400).send({ error: 'invalid_ids_page_size' })
        const result = await loadListSelectionIds(pool, {
          idSql: 'c.id::text',
          cursorIdSql: 'c.id',
          fromSql: contractFromSqlFor(listWhere),
          whereSql: listWhere,
          values,
          afterId: request.query.afterId,
          pageSize: idsPageSize,
        })
        if (!result.ok) return reply.code(400).send({ error: result.error })
        return { ids: result.ids, total: result.total, nextAfterId: result.nextAfterId }
      }
      const baseOrderBy = sortRules.length
        ? sortRules.map((rule) => `${contractSortExpressions[rule.field]} ${rule.direction === 'asc' ? 'ASC' : 'DESC'} NULLS LAST`).join(', ')
        : `${contractSortExpressions.ownerConfirmedAt} DESC NULLS LAST`
      const cursor = parseListTimeCursor(request.query.afterCreatedAt, request.query.afterId)
      const hasSearchRanking = !sortField && searchTerms.length > 0
      const useKeyset = Boolean(cursor) && !sortField && !hasSearchRanking
      const { listWhere: keyedWhere, listValues } = withListKeyset({
        whereSql: listWhere,
        values,
        cursor: useKeyset ? cursor : null,
        timeSql: ownerConfirmedAtSql,
        idSql: 'c.id',
        nullsLast: true,
      })
      const addListValue = (value: string | number | string[]) => { listValues.push(value); return `$${listValues.length}` }
      const searchRankSql = hasSearchRanking ? contractSearchRankSql(searchTerms, addListValue, searchScope) : null
      const orderBy = searchRankSql ? `(${searchRankSql}) ASC, ${baseOrderBy}` : baseOrderBy
      const offset = useKeyset ? 0 : (page - 1) * pageSize
      listValues.push(pageSize, offset)
      if (status) {
        facetValues.push(status)
        facetConditions.push(`${effectiveContractStatusSql} = $${facetValues.length}`)
      }
      const [rows, counts, unassignedResult, columnFilterFields] = await Promise.all([
        pool.query<LaborQueryRow>(
          `WITH paged_contracts AS (
             SELECT c.id, ROW_NUMBER() OVER (ORDER BY ${orderBy}, c.id DESC) AS _ord
               FROM ${contractFromSqlFor(`${keyedWhere} ${orderBy}`)}
              WHERE ${keyedWhere}
              ORDER BY ${orderBy}, c.id DESC
              LIMIT $${listValues.length - 1} OFFSET $${listValues.length}
           )
           SELECT ${contractSelect},
                  (${effectiveContractStatusSql}) AS workspace_contract_status,
                  ${laborOrderTypeSql} AS list_order_type,
                  ${laborListMaterialSql} AS list_material,
                  ${laborListStyleSql} AS list_style,
                  ${laborListRequirementsSql} AS list_production_requirements,
                  (${ownerConfirmedAtSql})::text AS owner_confirmed_at
             FROM supplier_contracts c
             JOIN paged_contracts _p ON _p.id = c.id
             ${contractListJoinsSql}
            ${contractBusinessIdJoinSql}
            ${relatedQuoteBusinessJoinSql}
            ORDER BY _p._ord`,
          listValues,
        ),
        loadListFacetCounts(pool, {
          fromSql: contractFromSqlFor(`${summaryWhere} ${effectiveContractStatusSql} ${contractChangedSql} ${contractUnassignedPurchaserSql} ${contractVoidedSql} ${contractClosedSql}`), where: summaryWhere, values: summaryValues,
          statusSql: effectiveContractStatusSql,
          categories: { changed_total: contractChangedSql, unassigned_total: contractUnassignedPurchaserSql, voided_total: contractVoidedSql, closed_total: contractClosedSql },
          category: category === 'changed' ? 'changed_total' : category === 'unassigned-purchaser' ? 'unassigned_total' : category === 'voided' ? 'voided_total' : category === 'closed' ? 'closed_total' : '', status,
        }),
        // Purchasers receive only a fixed global total: never apply their search
        // or column filters to inaccessible records, which would reveal metadata.
        canViewUnassignedPurchaser || !roles.has('purchaser') ? null : pool.query<{ unassigned_total: string | number }>(
          `SELECT COUNT(*)::int AS unassigned_total
             FROM supplier_contracts c
             JOIN production_quotes pq ON pq.id = c.production_quote_id
            WHERE pq.deleted_at IS NULL AND c.deleted_at IS NULL
              AND ${CONTRACT_WORKSPACE_VISIBLE_SQL} AND ${contractUnassignedPurchaserSql}
              AND ${testRecordListSql('pq')}`,
        ),
        loadSelectColumnFilterFields(pool, {
          fromSql: contractFromSql,
          fromSqlFor: contractFromSqlFor,
          expressions: contractColumnFilterExpressions,
          columnFilters,
          baseConditions: facetConditions,
          baseValues: facetValues,
          columnFilterLogic,
        }),
      ])
      const { totalResult, allCountResult, summaryResult, categoryResult } = counts
      const total = Number(totalResult.rows[0]?.total ?? 0)
      const lastRow = rows.rows[0] && rows.rows[rows.rows.length - 1]
      const testTotal = await loadWorkspaceTestTotal(pool, {
        alias: 'pq', unionId: session.unionId, scope: request.query.scope,
        conditions: summaryConditions, values: summaryValues, fromSql: contractFromSqlFor,
      })
      return {
        ...(testTotal === undefined ? {} : { testTotal }),
        records: rows.rows.map((row) => mapContractList(row, row.workspace_contract_status)),
        canIssueContracts: roles.has('super_admin') || roles.has('purchaser'),
        canUpdateLabor: false,
        canReturnContracts: roles.has('order_follower') || roles.has('super_admin'),
        canViewUnassignedPurchaser,
        total,
        page,
        pageSize,
        nextCursor: !sortField && !searchRankSql
          ? nextListTimeCursor({
            lastTime: lastRow?.owner_confirmed_at,
            lastId: lastRow?.id,
            page,
            pageSize,
            total,
            rowCount: rows.rows.length,
          })
          : null,
        summary: { ...summaryFromContractCounts(summaryResult.rows, Number(allCountResult.rows[0]?.total ?? 0)), byCategory: {
          changed: Number(categoryResult.rows[0]?.changed_total ?? 0),
          voided: Number(categoryResult.rows[0]?.voided_total ?? 0),
          closed: Number(categoryResult.rows[0]?.closed_total ?? 0),
          unassignedPurchaser: canViewUnassignedPurchaser
            ? Number(categoryResult.rows[0]?.unassigned_total ?? 0)
            : Number(unassignedResult?.rows[0]?.unassigned_total ?? 0),
        } },
        columnFilterFields,
      }
    } catch (error) {
      request.log.error({ err: error }, 'Contract list request failed')
      return reply.code(503).send({ error: 'contract_list_unavailable', requestId: request.id })
    }
  })
}
