import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { handleSearchInputEscape } from './focusSearchShortcut'
import { workspaceSearchCommitDelayMs } from './workspaceListModel'

export function useWorkspaceSearch(query: string, onQueryChange: (value: string) => void, debounceMs?: number) {
  const [draftQuery, setDraftQuery] = useState(query)
  const [composing, setComposing] = useState(false)
  const compositionRef = useRef(false)
  const externalQuery = useRef(query)
  const lastSent = useRef(query)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
  }
  const commit = (value: string) => {
    cancel()
    if (value === lastSent.current) return
    lastSent.current = value
    onQueryChange(value)
  }
  useEffect(() => {
    if (externalQuery.current !== query) {
      externalQuery.current = query
      lastSent.current = query
      setDraftQuery(query)
      return
    }
    if (composing || compositionRef.current) return
    const delay = workspaceSearchCommitDelayMs(draftQuery, lastSent.current)
    if (delay === null) return
    timer.current = setTimeout(() => {
      timer.current = null
      if (compositionRef.current) return
      const value = draftQuery.trim()
      if (value !== lastSent.current) {
        lastSent.current = value
        onQueryChange(value)
      }
    }, delay > 0 ? debounceMs ?? delay : delay)
    return () => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null }
  }, [draftQuery, query, composing, onQueryChange, debounceMs])
  return {
    draftQuery,
    setDraftQuery: (value: string) => {
      setDraftQuery(value)
      if (!value.trim() && !compositionRef.current) commit('')
    },
    clear: () => { setDraftQuery(''); commit('') },
    restore: (value: string) => { setDraftQuery(value); commit(value) },
    flush: () => { if (!compositionRef.current) commit(draftQuery.trim()) },
    onCompositionStart: () => { compositionRef.current = true; cancel(); setComposing(true) },
    onCompositionEnd: (value: string) => { compositionRef.current = false; setDraftQuery(value); setComposing(false) },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>, onConfirm?: (value: string) => void) => {
      const isComposing = compositionRef.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
      if (isComposing) return
      if (event.key === 'Enter') {
        event.preventDefault()
        const value = draftQuery.trim()
        commit(value)
        onConfirm?.(value)
        return
      }
      handleSearchInputEscape(event, draftQuery, {
        onClear: () => { setDraftQuery(''); commit('') }, onBlur: () => event.currentTarget.blur(),
      })
    },
  }
}
