import type { Pool } from 'pg'
import type { PermissionSession } from './permission-policies.js'
import { laborCanSync, laborSyncPairError, laborSyncWorkingPair } from './labor-sync-utils.js'
import { laborJobRoles, loadVisibleLaborRow, type LaborQueryRow, type WorkspaceRole } from './labor-workspace-access.js'
import { payloadFields } from './new-quote-fields.js'
import { syncNoteViewer } from './quote-sync-notes.js'
import { assertLaborTransferRows } from './labor-transfer-scope.js'

export async function laborSyncNotesSource(pool: Pool, input: {
  sourceRecordId: unknown
  session: NonNullable<PermissionSession> & { unionId: string }
  roles: Set<WorkspaceRole>
  target: LaborQueryRow
  material: string
  style: string
}) {
  if (input.sourceRecordId === undefined) return null
  if (typeof input.sourceRecordId !== 'string' || !input.sourceRecordId.trim() || input.sourceRecordId.length > 200) throw new Error('sync_source_required')
  const roles = laborJobRoles(input.roles)
  if (!laborCanSync(roles, input.target.labor_status, { actorUnionId: input.session.unionId, assignedQuoterUnionId: input.target.quoter_union_id })) throw new Error('labor_sync_forbidden')
  const source = await loadVisibleLaborRow(pool, input.sourceRecordId.trim(), roles, input.session.unionId)
  if (!source) throw new Error('labor_not_found')
  assertLaborTransferRows(input.target, source, input.session.unionId)
  const pair = await laborSyncWorkingPair(pool, payloadFields(source.fields))
  const error = laborSyncPairError(input.material, input.style, pair.material, pair.style)
  if (error) throw new Error(error)
  return { id: source.id, viewer: await syncNoteViewer(pool, input.session, 'labor') }
}
