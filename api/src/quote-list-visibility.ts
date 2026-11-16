import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { QuoteScope } from './quote-access.js'
import { quoteScopeChanged } from './quote-sse.js'
import type { createQuoteSseVisibility, QuoteAliases } from './quote-sse-visibility.js'
import { loadListSelectionIds } from './list-select-ids.js'

type Connection = {
  scope: QuoteScope
  test: boolean
  visibility: ReturnType<typeof createQuoteSseVisibility>
  invalidate: () => void
}
const connections = new WeakMap<FastifyInstance, Set<Connection>>()

/** Only initialized connections join; pre-ready reads are rechecked by ready. */
export function registerQuoteListVisibility(app: FastifyInstance, connection: Omit<Connection, 'test'>, recordScope: unknown) {
  let active = connections.get(app)
  if (!active) { active = new Set(); connections.set(app, active) }
  const entry = { ...connection, test: recordScope === 'test' }
  active.add(entry)
  return () => { active.delete(entry) }
}

export function beginQuoteListVisibilityRead(
  app: FastifyInstance, scope: QuoteScope, recordScope: unknown,
  request: Pick<FastifyRequest, 'raw'>, reply: Pick<FastifyReply, 'raw'>,
) {
  const reads = [...connections.get(app) ?? []]
    .filter(connection => connection.test === (recordScope === 'test') && !quoteScopeChanged(connection.scope, scope))
    .map(connection => ({ connection, read: connection.visibility.beginRead() }))
  let finished = false
  const cancel = () => {
    finished = true
    for (const { read } of reads) read.cancel()
  }
  request.raw.once('aborted', cancel)
  reply.raw.once('close', cancel)
  if (request.raw.aborted || reply.raw.destroyed || reply.raw.writableEnded) cancel()
  return {
    finish(quotes: readonly QuoteAliases[]) {
      if (finished) return
      finished = true
      for (const { connection, read } of reads) if (read.finish(quotes)) connection.invalidate()
    },
    dispose() {
      request.raw.off('aborted', cancel)
      reply.raw.off('close', cancel)
      cancel()
    },
  }
}

/** Observe the existing two queries, retaining both aliases for returned ids only. */
export async function loadQuoteSelectionWithAliases(pool: Pool, input: Parameters<typeof loadListSelectionIds>[1]) {
  let aliases: QuoteAliases[] = []
  const observedPool = {
    query: async (sql: string, values: unknown[]) => {
      const result = await pool.query<{ id?: string | null; selection_cursor?: string }>(sql, values)
      if (result.rows.some(row => row.selection_cursor !== undefined)) {
        aliases = result.rows.slice(0, input.pageSize).filter(row => row.id?.trim())
          .map(row => ({ localId: row.selection_cursor, recordId: row.id! }))
      }
      return result
    },
  } as unknown as Pool
  const result = await loadListSelectionIds(observedPool, input)
  return { result, aliases }
}
