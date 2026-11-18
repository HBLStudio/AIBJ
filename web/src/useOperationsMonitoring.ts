import { useCallback, useEffect, useRef, useState } from 'react'
import type { SystemMonitoringSnapshot } from '../../shared/system-monitoring'
import { ApiError, RequestTimeoutError } from './apiClient'
import { readSystemMonitoring } from './OperationsMonitoringRequest'

export function useOperationsMonitoring(active: boolean) {
  const [snapshot, setSnapshot] = useState<SystemMonitoringSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [paused, setPaused] = useState(false)
  const [visible, setVisible] = useState(() => document.visibilityState !== 'hidden')
  const [error, setError] = useState<string | null>(null)
  const [denied, setDenied] = useState(false)
  const [receivedAt, setReceivedAt] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now)
  const request = useRef<{ controller: AbortController; version: number } | null>(null)
  const generation = useRef(0)
  const mounted = useRef(false)
  const blocked = useRef(false)

  const invalidate = useCallback(() => {
    generation.current++
    request.current?.controller.abort()
    request.current = null
  }, [])
  const cancel = useCallback(() => {
    invalidate()
    setLoading(false)
  }, [invalidate])

  const refresh = useCallback(async (manual = false) => {
    if (!mounted.current || request.current || document.visibilityState === 'hidden' || (blocked.current && !manual)) return
    const controller = new AbortController()
    const version = ++generation.current
    request.current = { controller, version }
    setLoading(true)
    let timedOut = false
    const timer = window.setTimeout(() => {
      timedOut = true
      controller.abort(new RequestTimeoutError())
    }, 8000)
    const current = () => mounted.current && generation.current === version
    try {
      const data = await readSystemMonitoring(controller.signal)
      if (!current() || controller.signal.aborted) return
      blocked.current = false
      setDenied(false)
      setSnapshot(data)
      setReceivedAt(Date.now())
      setNow(Date.now())
      setError(null)
    } catch (reason) {
      if (!current() || (controller.signal.aborted && !timedOut)) return
      if (reason instanceof ApiError && (reason.status === 401 || reason.status === 403)) {
        blocked.current = true
        setDenied(true)
        setSnapshot(null)
        setReceivedAt(null)
        setError(reason.status === 401 ? '登录已失效，请重新登录后重试。' : '当前无权读取系统监控，请核对运维权限后重试。')
      } else if (timedOut || reason instanceof RequestTimeoutError) {
        setError('监控读取超时，请重试连接。')
      } else {
        setError(reason instanceof ApiError && reason.status === 404 ? '系统监控暂未上线或入口不可用，请稍后重试。' : '暂时无法取得系统监控，请重试连接。')
      }
    } finally {
      window.clearTimeout(timer)
      if (request.current?.version === version) {
        request.current = null
        if (mounted.current) setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    const change = () => {
      const next = document.visibilityState !== 'hidden'
      if (!next) cancel()
      setVisible(next)
    }
    document.addEventListener('visibilitychange', change)
    return () => {
      mounted.current = false
      invalidate()
      document.removeEventListener('visibilitychange', change)
    }
  }, [invalidate, cancel])

  useEffect(() => {
    if (!active || !visible || paused) { cancel(); return }
    void refresh()
    const interval = window.setInterval(() => void refresh(), 10_000)
    return () => { window.clearInterval(interval); cancel() }
  }, [active, visible, paused, cancel, refresh])

  useEffect(() => {
    if (!active || !visible) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active, visible])

  const stale = !!snapshot && (now - Date.parse(snapshot.generatedAt) > 30_000 || (receivedAt !== null && now - receivedAt > 30_000))
  return { snapshot, loading, paused, error, denied, stale, refresh: () => void refresh(true), togglePaused: () => setPaused(v => !v) }
}
