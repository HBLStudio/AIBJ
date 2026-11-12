import { legacyRecordViewPath, type LegacyRecordKind } from '../../shared/legacy-record-view.js'

// Keep existing links until both sides have been explicitly configured.
export function legacyReadDetailUrl(kind: LegacyRecordKind, recordId: string | null | undefined, fallback: string | null, secret = process.env.LEGACY_RECORD_BRIDGE_SECRET) {
  return secret && secret.length >= 32 && recordId && /^rec[a-zA-Z0-9]{1,197}$/.test(recordId)
    ? legacyRecordViewPath(kind, recordId) : fallback
}
