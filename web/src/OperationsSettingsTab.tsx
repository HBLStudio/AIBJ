import { LoadingStatus } from './LoadingStatus'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { UiButton } from './UiButton'

export type AdminSystemSetting = {
  key: string
  label: string
  description: string
  type: 'integer'
  min: number
  max: number
  value: number
}

type SettingsResponse = { settings?: AdminSystemSetting[] }

export function OperationsSettingsTab({ refreshSeq = 0 }: { refreshSeq?: number }) {
  const [settings, setSettings] = useState<AdminSystemSetting[]>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savedKey, setSavedKey] = useState<string | null>(null)
  const loadControllerRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const applySettings = (next: AdminSystemSetting[]) => {
    setSettings(next)
    setDrafts(Object.fromEntries(next.map((item) => [item.key, String(item.value)])))
  }

  const load = useCallback(async () => {
    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    setError(null)
    setLoading(true)
    try {
      const payload = await requestJson<SettingsResponse>('/api/admin/settings', { signal: controller.signal })
      if (controller.signal.aborted || !mountedRef.current) return
      applySettings(payload.settings ?? [])
    } catch (reason) {
      if (controller.signal.aborted || !mountedRef.current) return
      setError(readableApiError(reason, '系统配置暂时不可用，请稍后重试。'))
    } finally {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null
        if (!controller.signal.aborted && mountedRef.current) setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void load()
    return () => {
      mountedRef.current = false
      loadControllerRef.current?.abort()
    }
  }, [load, refreshSeq])

  const save = async (setting: AdminSystemSetting) => {
    const parsed = Number.parseInt((drafts[setting.key] ?? '').trim(), 10)
    if (!Number.isInteger(parsed) || parsed < setting.min || parsed > setting.max) {
      setError(`「${setting.label}」必须是 ${setting.min} 到 ${setting.max} 的整数。`)
      return
    }
    setSavingKey(setting.key)
    setError(null)
    setSavedKey(null)
    try {
      const payload = await requestJson<{ settings?: AdminSystemSetting[] }>('/api/admin/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: setting.key, value: parsed }),
      })
      if (!mountedRef.current) return
      applySettings(payload.settings ?? [{ ...setting, value: parsed }])
      setSavedKey(setting.key)
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableApiError(reason, '系统配置保存失败，请稍后重试。'))
    } finally {
      if (mountedRef.current) setSavingKey(null)
    }
  }

  if (loading && !settings.length) {
    return <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-12 text-center text-sm text-[#607078]"><LoadingStatus>正在加载系统配置...</LoadingStatus></div>
  }

  return <div className="space-y-4">
    {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span>{error}</span><button type="button" onClick={() => void load()} title="重试加载" aria-label="重试加载" className="grid size-8 shrink-0 place-items-center rounded-md border border-[#e6aa9c] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button></div>}
    {!settings.length && !error ? <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-12 text-center text-sm text-[#607078]">暂无系统参数。</div> : null}
    {settings.map((setting) => {
      const draft = drafts[setting.key] ?? String(setting.value)
      const parsed = Number.parseInt(draft.trim(), 10)
      const invalid = !Number.isInteger(parsed) || parsed < setting.min || parsed > setting.max
      const dirty = parsed !== setting.value
      const saving = savingKey === setting.key
      return <section key={setting.key} className="rounded-lg border border-[#dce5e6] bg-white p-5">
        <h2 className="text-base font-semibold text-[#2a3c45]">{setting.label}</h2>
        <p className="mt-1 text-sm leading-6 text-[#607078]">{setting.description}</p>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-[#40525b]">当前值</span>
            <input
              type="number"
              inputMode="numeric"
              min={setting.min}
              max={setting.max}
              step={1}
              aria-label={setting.label}
              disabled={saving}
              value={draft}
              onChange={(event) => {
                const next = event.target.value
                setDrafts((current) => ({ ...current, [setting.key]: next }))
                setSavedKey((current) => current === setting.key ? null : current)
              }}
              className="h-10 w-28 rounded-md border border-[#dce5e6] px-3 text-sm text-[#2a3c45] outline-none focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb] disabled:bg-[#f8fafb]"
            />
          </label>
          <UiButton
            type="button"
            disabled={saving || invalid || !dirty}
            onClick={() => void save(setting)}
            
           variant="primary" size="lg">
            {saving ? '保存中...' : '保存'}
          </UiButton>
          {savedKey === setting.key && <p className="text-sm text-[#087f68]">已保存</p>}
          {invalid && <p className="text-sm text-[#a94a36]">请输入 {setting.min} 到 {setting.max} 的整数。</p>}
        </div>
      </section>
    })}
  </div>
}
