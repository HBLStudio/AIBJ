import { useEffect, useRef, useState } from 'react'
import { authorizeWpsOriginalImages, readWpsOriginalImages, revokeWpsOriginalImages, WPS_HELPER_TOKEN_KEY } from './productionWpsOriginalImages'

function storedToken() { try { return sessionStorage.getItem(WPS_HELPER_TOKEN_KEY) ?? '' } catch { return '' } }
export function useWpsOriginalImages() {
  const [token, setToken] = useState(storedToken)
  const [needed, setNeeded] = useState(false)
  const [authorizing, setAuthorizing] = useState(false)
  const [message, setMessage] = useState('')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const store = (value: string) => {
    setToken(value)
    try { if (value) sessionStorage.setItem(WPS_HELPER_TOKEN_KEY, value); else sessionStorage.removeItem(WPS_HELPER_TOKEN_KEY) } catch { /* memory-only pairing still works */ }
  }
  return {
    needed, authorized: Boolean(token), authorizing, message,
    async resolve(references: string[], files: File[]) {
      setNeeded(true)
      try { return await readWpsOriginalImages(references, files, token) }
      catch (error) {
        const text = error instanceof Error ? error.message : 'WPS原图读取失败，请重试'
        if (/重新授权|先启用/.test(text)) store('')
        setMessage(text); throw error
      }
    },
    async authorize() {
      if (pending.current) return
      const controller = new AbortController()
      pending.current = controller; setAuthorizing(true); setMessage('')
      try {
        const value = await authorizeWpsOriginalImages(controller.signal)
        if (controller.signal.aborted || pending.current !== controller) { void revokeWpsOriginalImages(value).catch(() => {}); return }
        store(value)
        setMessage('已授权。请回到WPS重新复制单元格区域，再粘贴；不会自动读取之前的内容。')
      } catch (error) { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : '授权失败，请重试') }
      finally { if (pending.current === controller) { pending.current = null; if (!controller.signal.aborted) setAuthorizing(false) } }
    },
    async revoke() {
      const active = pending.current
      pending.current = null
      active?.abort()
      setAuthorizing(false)
      store('')
      try { if (token) await revokeWpsOriginalImages(token); setMessage('已撤销授权。') }
      catch { setMessage('已清除本页授权；助手暂未连接，可退出助手使全部授权失效。') }
    },
  }
}
export type WpsOriginalImagesAccess = ReturnType<typeof useWpsOriginalImages>
