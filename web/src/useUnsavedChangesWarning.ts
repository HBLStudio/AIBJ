import { useEffect } from 'react'
import { useBlocker } from 'react-router'

export function useUnsavedChangesWarning(dirty: boolean, message = '当前页面有未保存修改，确定要离开吗？') {
  const blocker = useBlocker(dirty)

  useEffect(() => {
    if (!dirty) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = message
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty, message])

  if (blocker.state !== 'blocked') return null
  return { message, proceed: blocker.proceed, reset: blocker.reset }
}
