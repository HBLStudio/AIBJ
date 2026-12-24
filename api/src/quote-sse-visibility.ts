import type { Pool } from 'pg'
import { quoteScopeCondition, type QuoteScope } from './quote-access.js'
import { canViewTestRecords, testRecordListSql, testRecordScopedListSql } from './test-record-scope.js'

export type QuoteAliases = { localId?: string; recordId?: string }

function quoteIds(quote: QuoteAliases) {
  return [quote.localId, quote.recordId].filter((id): id is string => Boolean(id))
}

/** Connection-private aliases; never include these in an anonymous invalidation. */
export function createQuoteSseVisibility() {
  const aliases = new Map<string, Set<string>>()
  const reads = new Set<Set<string>>()
  const remember = (quote: QuoteAliases) => {
    const ids = quoteIds(quote)
    const group = new Set(ids)
    for (const id of ids) {
      for (const alias of aliases.get(id) ?? []) group.add(alias)
    }
    for (const id of group) aliases.set(id, group)
  }
  return {
    remember,
    forget(quote: QuoteAliases) {
      let known = false
      const hidden = new Set(quoteIds(quote))
      for (const id of hidden) {
        const group = aliases.get(id)
        if (!group) continue
        known = true
        for (const alias of group) { hidden.add(alias); aliases.delete(alias) }
      }
      for (const read of reads) for (const id of hidden) read.add(id)
      return known
    },
    beginRead() {
      const hidden = new Set<string>()
      reads.add(hidden)
      return {
        finish(quotes: readonly QuoteAliases[]) {
          if (!reads.delete(hidden)) return false
          let invalidated = false
          for (const quote of quotes) {
            if (quoteIds(quote).some(id => hidden.has(id))) invalidated = true
            else remember(quote)
          }
          hidden.clear()
          return invalidated
        },
        cancel() { reads.delete(hidden); hidden.clear() },
      }
    },
    clear() {
      aliases.clear()
      for (const read of reads) read.clear()
      reads.clear()
    },
  }
}

export async function loadQuoteSseVisibility(pool: Pick<Pool, 'query'>, scope: QuoteScope, recordScope: unknown = '') {
  const values: string[] = []
  const canDeduplicateTestAccess = recordScope !== 'test' || canViewTestRecords(scope.unionId)
  const scopeCondition = quoteScopeCondition(scope, value => {
    values.push(value)
    return `$${values.length}`
  }, { includeTestAccess: !canDeduplicateTestAccess })
  const conditions = ['q.deleted_at IS NULL', testRecordScopedListSql('q', recordScope, scope.unionId)]
  if (scopeCondition) conditions.push(scopeCondition)
  const result = await pool.query<{ id: string; feishu_record_id: string | null }>(
    `SELECT q.id, q.feishu_record_id FROM quotes q WHERE ${conditions.join(' AND ')}`,
    values,
  )
  const visible = createQuoteSseVisibility()
  for (const row of result.rows) visible.remember({ localId: row.id, recordId: row.feishu_record_id ?? undefined })
  return visible
}
