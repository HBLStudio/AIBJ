import { useCallback, useEffect, useRef, useState } from 'react'
import { authorizeWpsOriginalImages, checkWpsImageHelper, readWpsOriginalImages, resumeWpsOriginalImages, revokeWpsOriginalImages, WpsHelperError, WpsHelperUpdateRequiredError, WPS_HELPER_TOKEN_KEY } from './productionWpsOriginalImages'

function storedToken() { try { return sessionStorage.getItem(WPS_HELPER_TOKEN_KEY) ?? '' } catch { return '' } }
const READ_ERROR_KEY = 'aibj-wps-last-read-error'
function storedReadError() { try { return sessionStorage.getItem(READ_ERROR_KEY) ?? '' } catch { return undefined } }
const cancelled = () => new Error('操作已取消，请在当前目标重新粘贴。')

export function useWpsOriginalImages() {
  const [token, setToken] = useState(storedToken)
  const [verified, setVerified] = useState(false)
  const tokenRef = useRef(token)
  const [needed, setNeeded] = useState(false)
  const [opened, setOpened] = useState(false)
  const [authorizing, setAuthorizing] = useState(false)
  const [checking, setChecking] = useState(false)
  const [installing, setInstalling] = useState(false)
  const installPending = useRef<AbortController | null>(null)
  const [needsTrust, setNeedsTrust] = useState(false)
  const [installedVersion, setInstalledVersion] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [readError, setReadError] = useState(() => storedReadError() ?? '')
  const pending = useRef<AbortController | null>(null)
  const operations = useRef(new Set<AbortController>())
  const generation = useRef(0)
  const suspended = useRef(false)
  useEffect(() => () => {
    generation.current++
    pending.current?.abort()
    installPending.current?.abort()
    for (const controller of operations.current) controller.abort()
  }, [])
  const store = useCallback((value: string) => {
    tokenRef.current = value
    setToken(value)
    setVerified(Boolean(value))
    try { if (value) sessionStorage.setItem(WPS_HELPER_TOKEN_KEY, value); else sessionStorage.removeItem(WPS_HELPER_TOKEN_KEY) } catch { /* Current connection still works without browser storage. */ }
  }, [])
  const rememberReadError = (value: string) => {
    setReadError(value)
    try { if (value) sessionStorage.setItem(READ_ERROR_KEY, value); else sessionStorage.removeItem(READ_ERROR_KEY) } catch { /* Keep the current read result when browser storage is unavailable. */ }
  }
  useEffect(() => {
    if (!installing) return
    const controller = new AbortController()
    installPending.current = controller
    const version = generation.current
    const deadline = Date.now() + 5 * 60_000
    let timer: ReturnType<typeof setTimeout>
    const valid = () => !controller.signal.aborted && version === generation.current
    const probe = async () => {
      try {
        const value = await resumeWpsOriginalImages(AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]))
        if (!valid()) return
        suspended.current = false
        setNeedsTrust(false)
        setInstalledVersion(null)
        store(value)
        setMessage('已连接。返回选中的图片格，直接粘贴即可。')
        setInstalling(false)
        return
      } catch (error) {
        if (!valid()) return
        if (error instanceof WpsHelperError && error.status === 401) {
          setInstalledVersion(null)
          setNeedsTrust(true)
          setMessage('图片助手已启动。请确认信任本站后连接。')
          setInstalling(false)
          return
        }
      }
      if (Date.now() >= deadline) {
        setInstalling(false)
        setMessage('暂未连接。请打开浏览器下载的安装文件并完成安装；如已安装，请允许本机网络访问后检查连接。')
      } else if (valid()) timer = setTimeout(() => void probe(), 2000)
    }
    void probe()
    return () => {
      controller.abort()
      clearTimeout(timer)
      if (installPending.current === controller) installPending.current = null
    }
  }, [installing, store])
  const current = (version: number, controller: AbortController) => version === generation.current && !controller.signal.aborted
  const invalidate = () => {
    generation.current++
    pending.current?.abort()
    pending.current = null
    installPending.current?.abort()
    setInstalling(false)
    for (const controller of operations.current) controller.abort()
    setAuthorizing(false)
    setChecking(false)
  }
  const check = async () => {
    if (pending.current || checking) return
    installPending.current?.abort()
    setInstalling(false)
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
      // Connectivity never proves that the previously rejected image can be read.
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
  }
  return {
    needed, authorized: Boolean(token) && verified, opened, authorizing, checking, installing, needsTrust, installedVersion, message, readError,
    open() {
      setOpened(true)
      const saved = storedReadError()
      if (saved !== undefined) setReadError(saved)
      void check()
    },
    beginInstall() {
      if (pending.current) return
      setOpened(true)
      setInstalling(true)
      setMessage('请打开浏览器下载的安装文件，按窗口提示确认安装。安装完成后，此处会自动连接。')
    },
    close() {
      pending.current?.abort()
      pending.current = null
      installPending.current?.abort()
      setInstalling(false)
      setAuthorizing(false)
      setOpened(false)
    },
    async resolve(references: string[], files: File[]) {
      setNeeded(true)
      const version = generation.current
      const controller = new AbortController()
      operations.current.add(controller)
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10 * 60_000)])
      let reading = false
      try {
        if (suspended.current) throw new WpsHelperError('本站连接已暂停，请在图片助手中确认后重新粘贴。', 401)
        let active = tokenRef.current
        // A saved connection may belong to 1.0.0; check before reading any images.
        if (active) {
          await checkWpsImageHelper(signal)
          if (!current(version, controller)) throw cancelled()
          setVerified(true)
        }
        if (!active) {
          active = await resumeWpsOriginalImages(signal)
          if (!current(version, controller)) throw cancelled()
          store(active)
        }
        setNeedsTrust(false)
        setInstalledVersion(null)
        reading = true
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
        rememberReadError('')
        return images
      } catch (error) {
        if (!current(version, controller)) throw cancelled()
        const connectionError = error instanceof WpsHelperError && (error.status === 401 || error.status === 0)
        if (reading && !connectionError) {
          rememberReadError(error instanceof Error ? error.message : '本次图片读取失败，请重新复制后重试。')
          // The paste report already contains the failure for each target. Keep
          // the verified connection and selection; do not interrupt it with setup.
          throw error
        }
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
    check,
    async authorize() {
      if (pending.current) return
      installPending.current?.abort()
      setInstalling(false)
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
