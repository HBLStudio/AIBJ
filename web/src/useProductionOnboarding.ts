import { useCallback, useEffect, useRef, useState } from 'react'
import {
  PRODUCTION_ONBOARDING_VERSION,
  readProductionOnboardingRecord,
  writeProductionOnboardingRecord,
  type ProductionOnboardingRecord,
} from './productionOnboardingModel'

export function useProductionOnboarding(unionId: string | null | undefined, ready: boolean) {
  const [record, setRecord] = useState<ProductionOnboardingRecord | null>(() => readProductionOnboardingRecord(unionId))
  const [inviteOpen, setInviteOpen] = useState(false)
  const promptedKey = useRef<string | null>(null)
  const identityKey = unionId || 'anonymous'

  useEffect(() => {
    setRecord(readProductionOnboardingRecord(unionId))
    setInviteOpen(false)
    promptedKey.current = null
  }, [unionId])

  useEffect(() => {
    if (!ready || !unionId || promptedKey.current === identityKey) return
    promptedKey.current = identityKey
    const current = readProductionOnboardingRecord(unionId)
    setRecord(current)
    if (!current) setInviteOpen(true)
  }, [identityKey, ready, unionId])

  const save = useCallback((next: Omit<ProductionOnboardingRecord, 'version'>) => {
    const normalized: ProductionOnboardingRecord = { ...next, version: PRODUCTION_ONBOARDING_VERSION }
    setRecord(normalized)
    writeProductionOnboardingRecord(unionId, normalized)
  }, [unionId])

  const markStarted = useCallback(() => {
    save({ ...(record ?? {}), started: true, dismissed: false })
    setInviteOpen(false)
  }, [record, save])

  const dismissInvite = useCallback(() => {
    save({ ...(record ?? {}), dismissed: true })
    setInviteOpen(false)
  }, [record, save])

  const markCompleted = useCallback(() => {
    save({ ...(record ?? {}), started: true, completed: true, dismissed: false })
    setInviteOpen(false)
  }, [record, save])

  return { record, inviteOpen, setInviteOpen, markStarted, dismissInvite, markCompleted }
}

