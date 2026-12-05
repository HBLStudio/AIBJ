import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { ExternalApiIdentity } from './public-api-auth.js'
import { canCreateQuote, getQuoteScope } from './quote-access.js'
import { getWorkspaceRoles } from './labor-workspace-access.js'
import { hasPolicyAction } from './permission-policies.js'

const unionId = z.string().trim().regex(/^on_[A-Za-z0-9_-]{1,180}$/)
const contextSchema = z.object({
  contractVersion: z.literal('project-owner-v1'), ownerUnionId: unionId,
  recordScope: z.literal('regular'), sourceProjectId: z.string().trim().min(1).max(200),
}).strict()
const ownerGrant = z.object({ ownerUnionId: unionId, laborQuoterUnionId: unionId.optional() }).strict()
const grantsSchema = z.array(z.object({ app: z.literal('jewelry-ai'), owners: z.array(ownerGrant).min(1).max(500) }).strict()).max(1)
export type ProjectCreationContext = z.infer<typeof contextSchema>
export type PublicProjectCreation = {
  identity: ExternalApiIdentity
  context: ProjectCreationContext
  kind: 'quote' | 'labor'
  key: string
  fingerprint: string
}
export type ProjectPerson = { userId: string; unionId: string; name: string }

export function publicCreationError(code: string, statusCode = 400): Error & { statusCode: number } {
  return Object.assign(new Error(code), { statusCode })
}

export function parseCreationContext(value: unknown): ProjectCreationContext {
  if (typeof value !== 'string' || value.length > 4_000) throw publicCreationError('invalid_creation_context')
  let parsed: unknown
  try { parsed = JSON.parse(value) } catch { throw publicCreationError('invalid_creation_context') }
  if (parsed && typeof parsed === 'object' && 'recordScope' in parsed && parsed.recordScope !== 'regular') {
    throw publicCreationError('record_scope_not_allowed')
  }
  const result = contextSchema.safeParse(parsed)
  if (!result.success) throw publicCreationError('invalid_creation_context')
  return result.data
}

export function resolveProjectOwnerGrant(config: AppConfig, app: string, owner: string) {
  let raw: unknown = []
  try { raw = JSON.parse(config.PUBLIC_PROJECT_OWNER_GRANTS || '[]') } catch { throw publicCreationError('public_api_configuration_invalid', 503) }
  const parsed = grantsSchema.safeParse(raw)
  if (!parsed.success || parsed.data.some(item => new Set(item.owners.map(person => person.ownerUnionId)).size !== item.owners.length)) {
    throw publicCreationError('public_api_configuration_invalid', 503)
  }
  const grant = parsed.data.find(item => item.app === app)?.owners.find(person => person.ownerUnionId === owner)
  if (!grant) throw publicCreationError('owner_identity_not_allowed', 403)
  return grant
}

export function projectCreationFingerprint(app: string, context: ProjectCreationContext, businessFingerprint: string) {
  return createHash('sha256').update(JSON.stringify({ app, ...context, businessFingerprint })).digest('hex')
}

/** Called inside the saving transaction, before claiming/replaying a key and again before commit. */
export async function authorizeProjectCreation(db: Pick<Pool, 'query'>, config: AppConfig, input: PublicProjectCreation) {
  const grant = resolveProjectOwnerGrant(config, input.identity.app, input.context.ownerUnionId)
  if (input.kind === 'labor' && !grant.laborQuoterUnionId) throw publicCreationError('labor_quoter_not_configured', 403)
  const ids = [...new Set([input.identity.user.unionId, grant.ownerUnionId, ...(input.kind === 'labor' ? [grant.laborQuoterUnionId!] : [])])].sort()
  const people = await db.query<{ id: string; feishu_union_id: string; name: string }>(
    'SELECT id, feishu_union_id, name FROM users WHERE feishu_union_id = ANY($1::text[]) AND is_active = true ORDER BY id FOR SHARE', [ids],
  )
  const person = (id: string): ProjectPerson => {
    const row = people.rows.find(row => row.feishu_union_id === id)
    if (!row) throw publicCreationError('owner_identity_unavailable', 422)
    return { userId: row.id, unionId: row.feishu_union_id, name: row.name }
  }
  const actor = person(input.identity.user.unionId)
  if (actor.userId !== input.identity.user.userId) throw publicCreationError('api_identity_unavailable', 503)
  const owner = person(grant.ownerUnionId)
  const pool = db as Pool
  if (input.kind === 'quote') {
    if (!canCreateQuote(await getQuoteScope(pool, actor))) throw publicCreationError('api_identity_not_allowed', 403)
    return { actor, owner, quoter: null }
  }
  const quoter = person(grant.laborQuoterUnionId!)
  for (const identity of [actor, quoter]) {
    const roles = await getWorkspaceRoles(pool, identity)
    if ((!roles.has('design_dev') && !roles.has('super_admin'))
      || !await hasPolicyAction(pool, identity, 'labor', 'labor.design_dev_order.create')) {
      throw publicCreationError('labor_api_identity_not_allowed', 403)
    }
  }
  return { actor, owner, quoter }
}

export async function claimProjectCreation(db: Pick<Pool, 'query'>, input: PublicProjectCreation) {
  const entityId = randomUUID()
  const inserted = await db.query<{ entity_id: string }>(`INSERT INTO public_business_creations
    (id, app, contract_version, entity_type, entity_id, owner_union_id, actor_union_id, source_project_id, idempotency_key, request_fingerprint)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
    ON CONFLICT(app,entity_type,idempotency_key) DO NOTHING RETURNING entity_id`, [randomUUID(), input.identity.app, input.context.contractVersion,
    input.kind, entityId, input.context.ownerUnionId, input.identity.user.unionId, input.context.sourceProjectId, input.key, input.fingerprint])
  if (inserted.rows[0]) return { entityId, replay: false }
  const existing = (await db.query<{ entity_id: string; owner_union_id: string; request_fingerprint: string }>(
    `SELECT entity_id,owner_union_id,request_fingerprint FROM public_business_creations
      WHERE app=$1 AND entity_type=$2 AND idempotency_key=$3 FOR UPDATE`, [input.identity.app, input.kind, input.key])).rows[0]
  if (!existing || existing.owner_union_id !== input.context.ownerUnionId || existing.request_fingerprint !== input.fingerprint) {
    throw publicCreationError('creation_idempotency_key_reused', 409)
  }
  return { entityId: existing.entity_id, replay: true }
}
