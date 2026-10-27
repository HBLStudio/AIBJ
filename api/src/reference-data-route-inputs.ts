import { z } from 'zod'
import { MAX_REFERENCE_FILL } from './reference-data-fill.js'
import { MAX_REFERENCE_PASTE } from './reference-data-paste.js'
import { ReferenceDataError } from './reference-data.js'

export const uuidSchema = z.string().uuid()
const fieldsSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]))
export const createBodySchema = z.object({ fields: fieldsSchema })
export const updateBodySchema = z.object({ fields: fieldsSchema, sourceVersion: z.number().int().nonnegative() })
const fillBodySchema = z.object({
  column: z.string().trim().min(1).max(80),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  items: z.array(z.object({
    id: z.string().uuid(),
    sourceVersion: z.number().int().nonnegative(),
  })).min(1).max(MAX_REFERENCE_FILL),
})

export function parseFillBody(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'reference_fill_invalid' as const }
  const raw = body as { items?: unknown; column?: unknown }
  if (!Array.isArray(raw.items)) return { error: 'reference_fill_empty' as const }
  if (raw.items.length === 0) return { error: 'reference_fill_empty' as const }
  if (raw.items.length > MAX_REFERENCE_FILL) return { error: 'reference_fill_too_many' as const }
  const parsed = fillBodySchema.safeParse(body)
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.path[0] === 'column')) return { error: 'reference_fill_column_invalid' as const }
    return { error: 'reference_fill_invalid' as const }
  }
  return { data: parsed.data }
}

const pasteBodySchema = z.object({
  items: z.array(z.object({
    id: z.string().uuid(),
    sourceVersion: z.number().int().nonnegative(),
    fields: fieldsSchema,
  })).min(1).max(MAX_REFERENCE_PASTE),
})

export function parsePasteBody(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'reference_paste_invalid' as const }
  const raw = body as { items?: unknown }
  if (!Array.isArray(raw.items) || raw.items.length === 0) return { error: 'reference_paste_empty' as const }
  if (raw.items.length > MAX_REFERENCE_PASTE) return { error: 'reference_paste_too_many' as const }
  const parsed = pasteBodySchema.safeParse(body)
  if (!parsed.success) return { error: 'reference_paste_invalid' as const }
  return { data: parsed.data }
}

export function sendError(reply: { code: (status: number) => { send: (body: unknown) => unknown } }, error: unknown, requestId: string, fallback: string, fallbackStatus = 500) {
  if (error instanceof ReferenceDataError) return reply.code(error.statusCode).send({ error: error.code, requestId })
  if (error instanceof z.ZodError) return reply.code(400).send({ error: 'reference_fields_invalid', requestId })
  return reply.code(fallbackStatus).send({ error: fallback, requestId })
}

