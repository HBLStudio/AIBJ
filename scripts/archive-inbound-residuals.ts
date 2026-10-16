import '../shared/load-env.js'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Client } from 'pg'
import { residualInboundEventSql } from '../shared/operations-health.js'

const usage = 'usage: npm.cmd run db:archive-inbound-residuals -- [--apply --confirm <selected-count>]'
const MAX_SAMPLE_IDS = 5
const residualWhereSql = residualInboundEventSql('e')

type ResidualEvent = {
  id: string
  event_id: string
  table_id: string
  record_id: string
  received_at: Date | null
}

function optionValue(args: string[], option: string) {
  const indexes = args.flatMap((argument, index) => argument === option ? [index] : [])
  if (indexes.length > 1) throw new Error(`${option}_repeated; ${usage}`)
  const index = indexes[0] ?? -1
  if (index === -1) return undefined
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${option}_value_required; ${usage}`)
  return value
}

const args = process.argv.slice(2)
const confirmation = optionValue(args, '--confirm')
const applyCount = args.filter((argument) => argument === '--apply').length
if (applyCount > 1) throw new Error(`apply_repeated; ${usage}`)
const apply = applyCount === 1
const knownOptions = new Set(['--confirm', '--apply'])
for (let index = 0; index < args.length; index += 1) {
  const argument = args[index]!
  if (!knownOptions.has(argument)) {
    if (index > 0 && args[index - 1] === '--confirm') continue
    throw new Error(`unknown_option:${argument}; ${usage}`)
  }
}
if (!apply && confirmation) throw new Error(`confirm_requires_apply; ${usage}`)
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const selectSql = `
  SELECT e.id,
         left(e.event_id, 120) AS event_id,
         left(e.table_id, 120) AS table_id,
         left(e.record_id, 120) AS record_id,
         e.received_at
  FROM inbound_events e
  WHERE ${residualWhereSql}
  ORDER BY e.received_at ASC, e.id ASC
`

const client = new Client({ connectionString: process.env.DATABASE_URL })
await client.connect()
try {
  const pendingResult = await client.query<{ total: string }>(
    `SELECT count(*)::text AS total FROM inbound_events WHERE status = 'pending'`,
  )
  const selectedResult = await client.query<ResidualEvent>(selectSql)
  const selected = selectedResult.rows
  const byTable: Record<string, number> = {}
  for (const row of selected) {
    byTable[row.table_id] = (byTable[row.table_id] ?? 0) + 1
  }
  const sampleEventIds = selected.slice(0, MAX_SAMPLE_IDS).map((row) => row.id)
  const remainingIfIgnored = Number(pendingResult.rows[0]?.total ?? 0) - selected.length
  const report = {
    generatedAt: new Date().toISOString(),
    mode: apply ? 'apply' : 'dry_run',
    totalPending: Number(pendingResult.rows[0]?.total ?? 0),
    selectedCount: selected.length,
    remainingPendingIfIgnored: remainingIfIgnored,
    byTable,
    sampleEventIds,
    oldestReceivedAt: selected[0]?.received_at ?? null,
    newestReceivedAt: selected[selected.length - 1]?.received_at ?? null,
    next: apply
      ? null
      : (selected.length === 0
        ? 'No matching residual inbound events.'
        : `Review this report, then rerun with --apply --confirm ${selected.length}.`),
  }
  if (!apply) {
    console.info(JSON.stringify(report))
    process.exitCode = 0
  } else {
    if (selected.length === 0) throw new Error(`no_matching_residual_inbound:${JSON.stringify(report)}`)
    if (confirmation !== String(selected.length)) throw new Error(`confirmation_must_match_selected_count:${JSON.stringify(report)}`)
    await client.query('BEGIN')
    try {
      const locked = await client.query<ResidualEvent>(`${selectSql} FOR UPDATE OF e`)
      if (locked.rowCount !== selected.length) throw new Error('archive_precondition_changed')
      const lockedIds = locked.rows.map((row) => row.id)
      const ignored = await client.query<{ id: string }>(
        `UPDATE inbound_events
         SET status = 'ignored',
             processed_at = COALESCE(processed_at, now())
         WHERE id = ANY($1::uuid[]) AND status = 'pending'
         RETURNING id`,
        [lockedIds],
      )
      if (ignored.rowCount !== lockedIds.length) throw new Error('archive_precondition_changed')
      const remaining = await client.query<{ total: string }>(
        `SELECT count(*)::text AS total FROM inbound_events WHERE status = 'pending'`,
      )
      await client.query('COMMIT')
      const remainingPending = Number(remaining.rows[0]?.total ?? 0)
      const applied = {
        ...report,
        ignoredInbound: ignored.rowCount,
        remainingPending,
        next: remainingPending === remainingIfIgnored
          ? 'Residual inbound events are now ignored. Rows were kept for webhook idempotency.'
          : 'Recount remaining pending inbound events before treating residual as cleared.',
      }
      const logDirectory = path.resolve('logs')
      await mkdir(logDirectory, { recursive: true })
      const logFile = path.join(logDirectory, `archive-inbound-residuals-${applied.generatedAt.replace(/[:.]/g, '-')}.json`)
      await writeFile(logFile, `${JSON.stringify({ ...applied, ignoredEventIds: lockedIds }, null, 2)}\n`, 'utf8')
      console.info(JSON.stringify({ ...applied, logFile }))
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    }
  }
} finally {
  await client.end()
}
