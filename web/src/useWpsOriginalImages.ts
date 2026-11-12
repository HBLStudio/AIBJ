import { useEffect, useRef, useState } from 'react'
import { authorizeWpsOriginalImages, checkWpsImageHelper, readWpsOriginalImages, resumeWpsOriginalImages, revokeWpsOriginalImages, WpsHelperError, WpsHelperUpdateRequiredError, WPS_HELPER_TOKEN_KEY } from './productionWpsOriginalImages'

function storedToken() { try { return sessionStorage.getItem(WPS_HELPER_TOKEN_KEY) ?? '' } catch { return '' } }
const cancelled = () => new Error('操作已取消，请在当前目标重新粘贴。')

export function useWpsOriginalImages() {
  const [token, setToken] = useState(storedToken)
  const [verified, setVerified] = useState(false)
  const tokenRef = useRef(token)
  const [needed, setNeeded] = useState(false)
  const [opened, setOpened] = useState(false)
  const [authorizing, setAuthorizing] = useState(false)
  const [checking, setChecking] = useState(false)
  const [needsTrust, setNeedsTrust] = useState(false)
  const [installedVersion, setInstalledVersion] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const pending = useRef<AbortController | null>(null)
  const operations = useRef(new Set<AbortController>())
  const generation = useRef(0)
  const suspended = useRef(false)
  useEffect(() => () => {
    generation.current++
    pending.current?.abort()
    for (const controller of operations.current) controller.abort()
  }, [])
  const store = (value: string) => {
    tokenRef.current = value
    setToken(value)
    setVerified(Boolean(value))
    try { if (value) sessionStorage.setItem(WPS_HELPER_TOKEN_KEY, value); else sessionStorage.removeItem(WPS_HELPER_TOKEN_KEY) } catch { /* Current connection still works without browser storage. */ }
  }
  const current = (version: number, controller: AbortController) => version === generation.current && !controller.signal.aborted
  const invalidate = () => {
    generation.current++
    pending.current?.abort()
    pending.current = null
    for (const controller of operations.current) controller.abort()
    setAuthorizing(false)
    setChecking(false)
  }
  return {
    needed, authorized: Boolean(token) && verified, opened, authorizing, checking, needsTrust, installedVersion, message,
    open() { setOpened(true) },
    close() {
      pending.current?.abort()
      pending.current = null
      setAuthorizing(false)
      setOpened(false)
    },
    async resolve(references: string[], files: File[]) {
      setNeeded(true)
      const version = generation.current
      const controller = new AbortController()
      operations.current.add(controller)
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10 * 60_000)])
      try {
        if (suspended.current) throw new WpsHelperError('本站连接已暂停，请在图片助手中确认后重新粘贴。', 401)
        let active = tokenRef.current
        // A saved connection may belong to 1.0.0; check before reading any images.
        if (active) {
          await checkWpsImageHelper(signal)
          if (!current(version, controller)) throw cancelled()
        }
        if (!active) {
          active = await resumeWpsOriginalImages(signal)
          if (!current(version, controller)) throw cancelled()
          store(active)
        }
        let images: File[]
        try { images = await readWpsOriginalImages(references, files, active, signal) }
        catch (error) {
          if (!(error instanceof WpsHelperError) || error.status !== 401) throw error
          if (!current(version, controller)) throw cancelled()
          store('')
          active = await resumeWpsOriginalImages(signal)
          if (!current(version, controller)) throw cancelled()
          store(active)
          images = await readWpsOriginalImages(references, files, active, signal)
        }
        if (!current(version, controller)) throw cancelled()
        setVerified(true)
        setNeedsTrust(false)
        setInstalledVersion(null)
        setMessage('')
        return images
      } catch (error) {
        if (!current(version, controller)) throw cancelled()
        setInstalledVersion(error instanceof WpsHelperUpdateRequiredError ? error.installedVersion : null)
        if (error instanceof WpsHelperError) {
          if (error.status === 401 || error.status === 0) store('')
          setNeedsTrust(error.status === 401)
        }
        setMessage(error instanceof Error ? error.message : '图片助手连接失败，请重试。')
        setOpened(true)
        throw error
      } finally { operations.current.delete(controller) }
    },
    async check() {
      if (pending.current || checking) return
      const version = generation.current
      const controller = new AbortController()
      operations.current.add(controller)
      setChecking(true)
      setMessage('')
      try {
        const value = await resumeWpsOriginalImages(AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]))
        if (!current(version, controller)) return
        suspended.current = false
        setNeedsTrust(false)
        setInstalledVersion(null)
        store(value)
        setMessage('已连接。返回选中的图片格，直接粘贴即可。')
      } catch (error) {
        if (current(version, controller)) {
          store('')
          setInstalledVersion(error instanceof WpsHelperUpdateRequiredError ? error.installedVersion : null)
          setNeedsTrust(error instanceof WpsHelperError && error.status === 401)
          setMessage(error instanceof Error ? error.message : '图片助手连接失败，请重试。')
        }
      } finally {
        operations.current.delete(controller)
        if (current(version, controller)) setChecking(false)
      }
    },
    async authorize() {
      if (pending.current) return
      const version = generation.current
      const controller = new AbortController()
      pending.current = controller
      setAuthorizing(true)
      setMessage('')
      try {
        const value = await authorizeWpsOriginalImages(controller.signal)
        if (!current(version, controller) || pending.current !== controller) { void revokeWpsOriginalImages(value).catch(() => {}); return }
        suspended.current = false
        setNeedsTrust(false)
        setInstalledVersion(null)
        store(value)
        setMessage('已连接。返回选中的图片格，直接粘贴即可。')
      } catch (error) {
        if (current(version, controller)) {
          if (error instanceof WpsHelperUpdateRequiredError) store('')
          setInstalledVersion(error instanceof WpsHelperUpdateRequiredError ? error.installedVersion : null)
          setMessage(error instanceof Error ? error.message : '网站确认失败，请重试。')
        }
      } finally {
        if (pending.current === controller) { pending.current = null; setAuthorizing(false) }
      }
    },
    async revoke() {
      invalidate()
      const version = generation.current
      const active = tokenRef.current
      suspended.current = true
      setNeedsTrust(true)
      store('')
      setChecking(true)
      try {
        // An expired connection can still revoke its remembered site through a fresh connection.
        try { await revokeWpsOriginalImages(active || await resumeWpsOriginalImages(AbortSignal.timeout(5000))) }
        catch (error) {
          if (!(error instanceof WpsHelperError) || error.status !== 401) throw error
          await revokeWpsOriginalImages(await resumeWpsOriginalImages(AbortSignal.timeout(5000)))
        }
        if (version === generation.current) setMessage('已撤销本站信任。再次使用时需重新确认。')
      } catch {
        if (version === generation.current) setMessage('本页已暂停连接，未能确认助手中的信任已撤销。请打开助手管理并撤销本站信任。')
      } finally { if (version === generation.current) setChecking(false) }
    },
  }
}
export type WpsOriginalImagesAccess = ReturnType<typeof useWpsOriginalImages>
