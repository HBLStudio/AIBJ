import { useCallback, useMemo, useRef, useState } from 'react'

export type DetailSaveOutcome = 'idle' | 'saved' | 'failed'

// Observe the existing save promise; this hook never starts or schedules a write.
export function useDetailSaveFeedback(recordKey: string | null) {
  const identity = useMemo(() => ({ recordKey }), [recordKey])
  const active = useRef(identity)
  active.current = identity
  const sequence = useRef(0)
  const [result, setResult] = useState<{ identity: typeof identity; outcome: DetailSaveOutcome }>({ identity, outcome: 'idle' })
  const track = useCallback(async <T,>(save: () => Promise<T>): Promise<T> => {
    const attempt = ++sequence.current
    const report = (outcome: DetailSaveOutcome) => {
      if (active.current === identity && sequence.current === attempt) setResult({ identity, outcome })
    }
    report('idle')
    try {
      const value = await save()
      report(value === false ? 'failed' : 'saved')
      return value
    } catch (error) {
      report('failed')
      throw error
    }
  }, [identity])
  return { outcome: result.identity === identity ? result.outcome : 'idle', track }
}
