import { LoadingStatus } from './LoadingStatus'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCircle2, Info, RotateCcw, Server } from 'lucide-react'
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

export type AdminSystemOverview = {
  releaseId: string | null
  nodeVersion: string
  diskRetentionDays: number
  supplierCollaboration: {
    configured: boolean
    env: string | null
    dataScope: string | null
    versionedSnapshot: boolean
    hasTargetUrl: boolean
  }
  productionProgress: {
    enabled: boolean
    flagEnabled: boolean
    hasChatId: boolean
    requirementsSource: string
  }
  publicApi: {
    tokenCount: number
    projectOwnerGrantCount: number
  }
  feishu: {
    oauthConfigured: boolean
    eventSubscriptionConfigured: boolean
  }
}

type SettingsResponse = {
  settings?: AdminSystemSetting[]
  overview?: AdminSystemOverview
}

function StatusPill({ active, onLabel = '已启用', offLabel = '未启用' }: { active: boolean; onLabel?: string; offLabel?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${active ? 'border-[#b9d8cf] bg-[#eef8f5] text-[#0f5c4c]' : 'border-[#dce5e6] bg-[#f8fafb] text-[#607078]'}`}>
    {active && <CheckCircle2 size={11} aria-hidden="true" />}
    {active ? onLabel : offLabel}
  </span>
}

export function OperationsSettingsTab({ refreshSeq = 0 }: { refreshSeq?: number }) {
  const [settings, setSettings] = useState<AdminSystemSetting[]>([])
  const [overview, setOverview] = useState<AdminSystemOverview | null>(null)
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
      setOverview(payload.overview ?? null)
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
      const payload = await requestJson<SettingsResponse>('/api/admin/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: setting.key, value: parsed }),
      })
      if (!mountedRef.current) return
      applySettings(payload.settings ?? [{ ...setting, value: parsed }])
      if (payload.overview) setOverview(payload.overview)
      setSavedKey(setting.key)
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableApiError(reason, '系统配置保存失败，请稍后重试。'))
    } finally {
      if (mountedRef.current) setSavingKey(null)
    }
  }

  if (loading && !settings.length && !overview) {
    return <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-12 text-center text-sm text-[#607078]"><LoadingStatus>正在加载系统配置...</LoadingStatus></div>
  }

  return <div className="space-y-5">
    {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span>{error}</span><button type="button" onClick={() => void load()} title="重试加载" aria-label="重试加载" className="grid size-8 shrink-0 place-items-center rounded-md border border-[#e6aa9c] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button></div>}

    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold text-[#2a3c45]">运行参数（在线可调）</h2>
        <p className="mt-0.5 text-xs text-[#607078]">修改保存后立即生效并记入系统审计日志。</p>
      </div>
      {!settings.length && !error ? <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-10 text-center text-sm text-[#607078]">暂无可调系统参数。</div> : null}
      {settings.map((setting) => {
        const draft = drafts[setting.key] ?? String(setting.value)
        const parsed = Number.parseInt(draft.trim(), 10)
        const invalid = !Number.isInteger(parsed) || parsed < setting.min || parsed > setting.max
        const dirty = parsed !== setting.value
        const saving = savingKey === setting.key
        return <article key={setting.key} className="rounded-lg border border-[#dce5e6] bg-white p-5">
          <h3 className="text-base font-semibold text-[#2a3c45]">{setting.label}</h3>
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
              variant="primary"
              size="lg"
            >
              {saving ? '保存中...' : '保存'}
            </UiButton>
            {savedKey === setting.key && <p className="text-sm text-[#087f68]">已保存</p>}
            {invalid && <p className="text-sm text-[#a94a36]">请输入 {setting.min} 到 {setting.max} 的整数。</p>}
          </div>
        </article>
      })}
    </section>

    {overview && <section className="space-y-3">
      <div className="flex items-center gap-2">
        <Server size={16} className="text-[#087f68]" aria-hidden="true" />
        <div>
          <h2 className="text-sm font-semibold text-[#2a3c45]">系统接入与运行概览（只读）</h2>
          <p className="mt-0.5 text-xs text-[#607078]">反映当前服务实例的环境配置与开关状态，不包含任何密钥或令牌明文。</p>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <article className="rounded-lg border border-[#dce5e6] bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#263c43]">供应商协作（SRM）</h3>
            <StatusPill active={overview.supplierCollaboration.configured} onLabel="已配置" offLabel="未配置" />
          </div>
          <dl className="mt-3 space-y-1.5 text-xs text-[#607078]">
            <div className="flex justify-between gap-2"><dt>协作环境 / 数据范围</dt><dd className="font-medium text-[#263c43]">{overview.supplierCollaboration.env ?? '—'} / {overview.supplierCollaboration.dataScope ?? '—'}</dd></div>
            <div className="flex justify-between gap-2"><dt>快照版本控制（V2）</dt><dd className="font-medium text-[#263c43]">{overview.supplierCollaboration.versionedSnapshot ? '已启用' : '未启用'}</dd></div>
            <div className="flex justify-between gap-2"><dt>SRM 目标地址</dt><dd className="font-medium text-[#263c43]">{overview.supplierCollaboration.hasTargetUrl ? '已配置' : '未配置'}</dd></div>
          </dl>
        </article>

        <article className="rounded-lg border border-[#dce5e6] bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#263c43]">外部开放接口（Jewelry AI）</h3>
            <StatusPill active={overview.publicApi.tokenCount > 0} onLabel="已授权" offLabel="未配置" />
          </div>
          <dl className="mt-3 space-y-1.5 text-xs text-[#607078]">
            <div className="flex justify-between gap-2"><dt>已配置应用令牌</dt><dd className="font-medium tabular-nums text-[#263c43]">{overview.publicApi.tokenCount} 个</dd></div>
            <div className="flex justify-between gap-2"><dt>项目负责人代建授权</dt><dd className="font-medium tabular-nums text-[#263c43]">{overview.publicApi.projectOwnerGrantCount} 项</dd></div>
          </dl>
        </article>

        <article className="rounded-lg border border-[#dce5e6] bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#263c43]">飞书平台与推送</h3>
            <StatusPill active={overview.feishu.oauthConfigured} onLabel="登录已就绪" offLabel="登录未配置" />
          </div>
          <dl className="mt-3 space-y-1.5 text-xs text-[#607078]">
            <div className="flex justify-between gap-2"><dt>事件订阅校验</dt><dd className="font-medium text-[#263c43]">{overview.feishu.eventSubscriptionConfigured ? '已配置' : '未配置'}</dd></div>
            <div className="flex justify-between gap-2"><dt>生产进度每日汇总</dt><dd className="font-medium text-[#263c43]">{overview.productionProgress.enabled ? '已启用' : '未启用'}（{overview.productionProgress.requirementsSource === 'follower' ? '跟单要求' : '业务要求'}）</dd></div>
          </dl>
        </article>

        <article className="rounded-lg border border-[#dce5e6] bg-white p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#263c43]">运行环境与数据保留</h3>
            <span className="inline-flex items-center gap-1 text-xs text-[#607078]"><Info size={12} aria-hidden="true" />自动维护</span>
          </div>
          <dl className="mt-3 space-y-1.5 text-xs text-[#607078]">
            <div className="flex justify-between gap-2"><dt>当前接口版本</dt><dd className="font-mono font-medium text-[#263c43]">{overview.releaseId ?? '本地开发实例'}</dd></div>
            <div className="flex justify-between gap-2"><dt>Node 运行时</dt><dd className="font-mono font-medium text-[#263c43]">{overview.nodeVersion}</dd></div>
            <div className="flex justify-between gap-2"><dt>历史队列与入站载荷保留</dt><dd className="font-medium text-[#263c43]">{overview.diskRetentionDays} 天</dd></div>
          </dl>
        </article>
      </div>
    </section>}
  </div>
}
