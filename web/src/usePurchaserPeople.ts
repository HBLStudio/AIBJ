import { useEffect, useState } from 'react'
import { requestJson } from './apiClient'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config'

export type PurchaserPerson = { unionId: string; name: string; avatarUrl?: string | null }
export type PurchaserDirectory = { users: PurchaserPerson[]; labels: Record<string, string> }

export function usePurchaserPeople(category: string) {
  const [directory, setDirectory] = useState<PurchaserDirectory>({ users: [], labels: {} })
  useEffect(() => {
    if (category !== SUPPLIER_ROSTER_TABLE) {
      setDirectory({ users: [], labels: {} })
      return
    }
    let active = true
    void requestJson<{ users?: PurchaserPerson[]; labels?: Record<string, string> }>('/api/data/purchasers').then((result) => {
      if (active) setDirectory({ users: result.users ?? [], labels: result.labels ?? {} })
    }).catch(() => {
      if (active) setDirectory({ users: [], labels: {} })
    })
    return () => { active = false }
  }, [category])
  return directory
}

export function purchaserLabel(people: PurchaserPerson[], labels: Record<string, string>, unionId: string | null | undefined) {
  const id = unionId?.trim() ?? ''
  if (!id) return ''
  return labels[id] || people.find((person) => person.unionId === id)?.name || id
}
