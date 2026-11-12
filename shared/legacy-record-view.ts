import { z } from 'zod'

export type LegacyRecordKind = 'quote' | 'labor'
export type LegacyReadIdentity = { unionId: string; name: string; role: string | null }
export type LegacyValue = { label: string; value?: string; children?: LegacyValue[] }
const valueSchema: z.ZodType<LegacyValue> = z.lazy(() => z.object({
  label: z.string().max(200), value: z.string().max(256_000).optional(),
  children: z.array(valueSchema).max(500).optional(),
}))
export const legacyRecordViewSchema = z.object({
  kind: z.enum(['quote', 'labor']), recordId: z.string().regex(/^rec[a-zA-Z0-9]{1,197}$/),
  fields: z.array(valueSchema).max(500),
  images: z.array(z.object({
    label: z.string().max(100), name: z.string().max(500),
    fileToken: z.string().regex(/^[a-zA-Z0-9_-]{1,500}$/),
  })).max(500),
})
export type LegacyRecordView = z.infer<typeof legacyRecordViewSchema>

export function legacyRecordViewPath(kind: LegacyRecordKind, recordId: string) {
  return `/legacy-record/${kind}/${encodeURIComponent(recordId)}`
}
