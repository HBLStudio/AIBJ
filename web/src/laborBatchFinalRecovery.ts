import { restoreLaborBatchFinalAttempt, type LaborBatchFinalAttempt } from './laborBatchFinalAttempt'

export type LaborBatchFinalRecovery = {
  storageKey: string
  owner: symbol
  attempt: LaborBatchFinalAttempt | null
}

// Keep snapshots rather than live attempts: a displaced request may still mutate its receipts.
const recoveries = new Map<string, { owner: symbol | null; raw: string | null }>()

function readSnapshot(storageKey: string) {
  const saved = recoveries.get(storageKey)
  if (saved) return saved.raw
  try { return sessionStorage.getItem(storageKey) } catch { return null }
}

export function createLaborBatchFinalRecovery(unionId: string | null): LaborBatchFinalRecovery {
  const storageKey = `aibj.labor-batch-final.v1:${unionId ?? ''}`
  return { storageKey, owner: Symbol(), attempt: restoreLaborBatchFinalAttempt(readSnapshot(storageKey)) }
}

export function claimLaborBatchFinalRecovery(state: LaborBatchFinalRecovery) {
  if (recoveries.get(state.storageKey)?.owner === state.owner) return
  // Claim only after React commits; discarded/StrictMode renders cannot displace an owner.
  const raw = readSnapshot(state.storageKey)
  state.attempt = restoreLaborBatchFinalAttempt(raw)
  recoveries.set(state.storageKey, { owner: state.owner, raw })
}

export function ownsLaborBatchFinalRecovery(state: LaborBatchFinalRecovery, attempt = state.attempt) {
  return recoveries.get(state.storageKey)?.owner === state.owner && state.attempt === attempt
}

export function releaseLaborBatchFinalRecovery(state: LaborBatchFinalRecovery) {
  const saved = recoveries.get(state.storageKey)
  if (saved?.owner === state.owner) saved.owner = null
}

export function persistLaborBatchFinalRecovery(
  state: LaborBatchFinalRecovery,
  expected: LaborBatchFinalAttempt | null,
  next = expected,
) {
  if (!ownsLaborBatchFinalRecovery(state, expected)) return false
  const raw = next ? JSON.stringify(next) : null
  state.attempt = next
  recoveries.set(state.storageKey, { owner: state.owner, raw })
  try {
    if (raw) sessionStorage.setItem(state.storageKey, raw)
    else sessionStorage.removeItem(state.storageKey)
  } catch { /* The owned snapshot still supports remount/retry without browser storage. */ }
  return true
}
