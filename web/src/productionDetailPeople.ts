import type { ProductionPerson } from './productionWorkspaceTypes'

export function shouldShowProductionDetailPerson(syncStatus: string | null | undefined, person: ProductionPerson | null | undefined) {
  return syncStatus !== 'local_only' || Boolean(person)
}
