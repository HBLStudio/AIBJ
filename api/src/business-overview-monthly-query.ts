import type { Pool } from 'pg'
import { overviewFromDateSql, overviewRosterSql } from './business-overview-query.js'
import { shanghaiDate, type OverviewRosterPerson } from './business-overview.js'
import { assembleMonthlySku, type MonthlySkuCount, type OverviewMonthlySku } from './business-overview-monthly.js'
import {
  overviewSkuQuoterApprovedSql,
  overviewSkuQuoterSubmittedSql,
  overviewSkuSalesOrderedSql,
  overviewSkuSalesProducedSql,
  overviewSkuSalesSubmittedSql,
} from './business-overview-monthly-sql.js'

function asText(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function asNumber(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function asBool(value: unknown) {
  return value === true || value === 't' || value === 'true'
}

function countRows(rows: Array<Record<string, unknown>>, totalKey: string): MonthlySkuCount[] {
  return rows.map((row) => ({
    grain: asText(row.grain),
    unionId: asText(row.union_id),
    name: asText(row.name),
    avatarUrl: asText(row.avatar_url) || null,
    total: asNumber(row[totalKey]),
  }))
}

function rosterPeople(rows: Array<Record<string, unknown>>): OverviewRosterPerson[] {
  return rows.map((row) => ({
    unionId: asText(row.union_id),
    name: asText(row.name) || '未命名',
    avatarUrl: asText(row.avatar_url) || null,
    sales: asBool(row.is_sales),
    quoter: asBool(row.is_quoter),
  })).filter((person) => person.unionId)
}

export async function loadOverviewMonthlySku(pool: Pool, now = new Date()): Promise<OverviewMonthlySku> {
  const toDate = shanghaiDate(now)
  const earliest = await pool.query<{ overview_from_date: string | null }>(overviewFromDateSql)
  const fromDate = asText(earliest.rows[0]?.overview_from_date) || toDate
  const dates = [fromDate, toDate]
  const [quoterSubmitted, quoterApproved, salesSubmitted, salesOrdered, salesProduced, roster] = await Promise.all([
    pool.query<Record<string, unknown>>(overviewSkuQuoterSubmittedSql, dates),
    pool.query<Record<string, unknown>>(overviewSkuQuoterApprovedSql, dates),
    pool.query<Record<string, unknown>>(overviewSkuSalesSubmittedSql, dates),
    pool.query<Record<string, unknown>>(overviewSkuSalesOrderedSql, dates),
    pool.query<Record<string, unknown>>(overviewSkuSalesProducedSql, dates),
    pool.query<Record<string, unknown>>(overviewRosterSql),
  ])
  return assembleMonthlySku({
    fromDate,
    toDate,
    quoterSubmitted: countRows(quoterSubmitted.rows, 'sku_quoter_submitted'),
    quoterApproved: countRows(quoterApproved.rows, 'sku_quoter_approved'),
    salesSubmitted: countRows(salesSubmitted.rows, 'sku_sales_submitted'),
    salesOrdered: countRows(salesOrdered.rows, 'sku_sales_ordered'),
    salesProduced: countRows(salesProduced.rows, 'sku_sales_produced'),
    roster: rosterPeople(roster.rows),
  })
}
