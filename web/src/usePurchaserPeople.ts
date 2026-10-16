import { useEffect, useState } from 'react'
import { requestJson } from './apiClient'
import { SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config'

export type PurchaserPerson = { unionId: string; name: string; avatarUrl?: string | null }

export function usePurchaserPeople(category: string) {
  const [people, setPeople] = useState<PurchaserPerson[]>([])
  useEffect(() => {
    if (category !== SUPPLIER_ROSTER_TABLE) {
      setPeople([])
      return
    }
    let active = true
    void requestJson<{ users?: PurchaserPerson[] }>('/api/data/purchasers').then((result) => {
      if (active) setPeople(result.users ?? [])
    }).catch(() => {
      if (active) setPeople([])
    })
    return () => { active = false }
  }, [category])
  return people
}

export function purchaserLabel(people: PurchaserPerson[], unionId: string | null | undefined) {
  const id = unionId?.trim() ?? ''
  if (!id) return ''
  return people.find((person) => person.unionId === id)?.name || id
}
