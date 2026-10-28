import { useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router'
import { isUnsavedReloadShortcut } from './unsavedChangesShortcut'

export type UnsavedChangesWarning = { kind: 'leave' | 'reload'; message: string; proceed: () => void; reset: () => void }

export function useUnsavedChangesWarning(dirty: boolean, message = '离开此页面后，尚未保存的内容将丢失。'): UnsavedChangesWarning | null {
  const blocker = useBlocker(dirty)
  const [reloadRequested, setReloadRequested] = useState(false)
  const allowUnload = useRef(false)

  useEffect(() => {
    if (!dirty) { setReloadRequested(false); allowUnload.current = false; return }
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (allowUnload.current) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty])

  useEffect(() => {
    if (!dirty) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isUnsavedReloadShortcut(event)) return
      event.preventDefault()
      event.stopPropagation()
      if (blocker.state !== 'blocked') setReloadRequested(true)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [dirty, blocker.state])

  if (blocker.state === 'blocked') {
    const { proceed, reset } = blocker
    return { kind: 'leave', message, proceed: () => { setReloadRequested(false); proceed() }, reset: () => { setReloadRequested(false); reset() } }
  }
  if (!dirty || !reloadRequested) return null
  return {
    kind: 'reload', message: '刷新此页面后，尚未保存的内容将丢失。',
    reset: () => setReloadRequested(false),
    proceed: () => { allowUnload.current = true; setReloadRequested(false); window.location.reload() },
  }
}
