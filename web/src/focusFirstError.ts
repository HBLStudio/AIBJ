import { useEffect } from 'react'

export function useFocusFirstError(errorSignal: string | null | undefined) {
  useEffect(() => {
    if (!errorSignal) return
    requestAnimationFrame(() => {
      const invalid = document.querySelector<HTMLElement>('[aria-invalid="true"]')
      const alert = document.querySelector<HTMLElement>('[role="alert"]')
      ;(invalid ?? alert)?.focus({ preventScroll: false })
    })
  }, [errorSignal])
}
