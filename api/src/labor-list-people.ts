import type { Pool } from 'pg'
import { resolveLocalPeople, type LocalPerson } from './user-profiles.js'

type LaborListPersonRecord = {
  salesperson: LocalPerson | null
  quoter: LocalPerson | null
}

export async function resolveLaborListPeople(
  pool: Pool,
  records: LaborListPersonRecord[],
  onError: (error: unknown) => void,
) {
  try {
    await resolveLocalPeople(pool, records.flatMap((record) => [record.salesperson, record.quoter]))
  } catch (error) {
    onError(error)
  }
}
