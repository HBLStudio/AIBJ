import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw, ShieldAlert, Send } from 'lucide-react'
import { ApiError, requestJson } from './apiClient'
import { readableApiError } from './errorMessages'

const FALLBACK_CONTACTS = ['黄彬琳', '王沈翔']

type RequestableRole = { code: string; name: string; description: string }

type AccessRequestSummary = {
  id: string
  roleCode: string
  roleName: string
  status: 'pending' | 'approved' | 'rejected'
  grantStatus: 'pending' | 'succeeded' | 'failed' | null
  createdAt: string
  reviewedAt: string | null
}

type AccessRequestMeta = {
  contacts: Array<{ name: string }>
  roles: RequestableRole[]
  canApply: boolean
  latest: AccessRequestSummary | null
}

type AccessDeniedPageProps = {
  userName: string
  previewing: boolean
  onAccessGranted: () => Promise<void> | void
}

function contactNames(meta: AccessRequestMeta | null) {
  const names = (meta?.contacts ?? []).map((item) => item.name.trim()).filter(Boolean)
  return names.length ? names : FALLBACK_CONTACTS
}

export function AccessDeniedPage({ userName, previewing, onAccessGranted }: AccessDeniedPageProps) {
  const [meta, setMeta] = useState<AccessRequestMeta | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [applying, setApplying] = useState(false)
  const [selectedRole, setSelectedRole] = useState<string>('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const loadMeta = useCallback(async (signal?: AbortSignal) => {
    const payload = await requestJson<AccessRequestMeta>('/api/access-requests/meta', { signal })
    if (signal?.aborted) return payload
    setMeta(payload)
    setLoadError(null)
    setSelectedRole((current) => current || payload.roles[0]?.code || '')
    return payload
  }, [])

  useEffect(() => {
    if (previewing) return
    const controller = new AbortController()
    void loadMeta(controller.signal).catch((reason) => {
      if (controller.signal.aborted) return
      setLoadError(readableApiError(reason, '无法加载权限申请信息，请稍后重试。'))
    })
    return () => controller.abort()
  }, [loadMeta, previewing])

  useEffect(() => {
    if (previewing) return
    const latest = meta?.latest
    if (latest?.status !== 'pending' && !(latest?.status === 'approved' && latest.grantStatus !== 'succeeded')) return
    const timer = window.setInterval(() => {
      void loadMeta().catch(() => undefined)
    }, 5000)
    return () => window.clearInterval(timer)
  }, [loadMeta, meta?.latest, previewing])

  const grantedRef = useRef(false)
  useEffect(() => {
    if (previewing || meta?.latest?.status !== 'approved' || meta.latest.grantStatus !== 'succeeded' || grantedRef.current) return
    grantedRef.current = true
    void Promise.resolve(onAccessGranted()).catch(() => undefined)
  }, [meta?.latest?.grantStatus, meta?.latest?.status, onAccessGranted, previewing])

  const submit = async () => {
    if (!selectedRole) {
      setSubmitError('请选择要申请的角色。')
      return
    }
    setSubmitting(true)
    setSubmitError(null)
    try {
      await requestJson('/api/access-requests', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ roleCode: selectedRole }),
      })
      setApplying(false)
      await loadMeta()
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409 && reason.code === 'access_request_pending') {
        setApplying(false)
        await loadMeta().catch(() => undefined)
        return
      }
      setSubmitError(readableApiError(reason, '提交申请失败，请稍后重试。'))
    } finally {
      setSubmitting(false)
    }
  }

  const refresh = async () => {
    setRefreshing(true)
    try {
      if (!previewing) await loadMeta()
      await onAccessGranted()
    } catch (reason) {
      setLoadError(readableApiError(reason, '刷新失败，请稍后重试。'))
    } finally {
      setRefreshing(false)
    }
  }

  if (previewing) {
    return (
      <section className="rounded-lg border border-border bg-white px-6 py-10 text-center shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
        <ShieldAlert size={28} className="mx-auto text-brand" />
        <h1 className="mt-4 text-xl font-semibold text-ink-strong">当前预览身份没有工作台权限</h1>
        <p className="mt-2 text-sm text-muted">当前预览身份没有尚达 PCM 工作台访问权限。</p>
      </section>
    )
  }

  const contacts = contactNames(meta)
  const latest = meta?.latest
  const waiting = latest?.status === 'pending'
  const approved = latest?.status === 'approved'
  const rejected = latest?.status === 'rejected'

  return (
    <section className="mx-auto w-full max-w-xl rounded-lg border border-border bg-white px-6 py-8 shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
      <div className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-lg bg-[#fff4d9] text-[#9a6a18]">
          <ShieldAlert size={22} />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-ink-strong">还没有工作台权限</h1>
          <p className="mt-1 text-sm leading-6 text-muted">
            {userName ? `${userName}，` : ''}当前账号可以登录，但还没有可进入的工作台。
          </p>
        </div>
      </div>

      <div className="mt-6 rounded-md border border-border bg-surface-muted px-4 py-3">
        <p className="text-xs font-semibold tracking-wide text-[#6d7c74]">开通方式</p>
        <p className="mt-2 text-sm leading-6 text-text">
          请在飞书联系 <span className="font-semibold text-ink-strong">{contacts.join('、')}</span> 开通权限，
          或在本页提交申请。申请会发给黄彬琳，她在飞书卡片里同意后会自动开通。
          如需「仅阅读」或「可编辑」，请联系管理员配置具体工作台范围。
        </p>
      </div>

      {loadError && <p role="alert" className="mt-4 rounded-md bg-danger-surface px-3 py-2 text-sm text-danger">{loadError}</p>}

      {waiting && (
        <p className="mt-4 rounded-md border border-brand-surface-hover bg-brand-surface px-3 py-2 text-sm text-brand-ink">
          已提交「{latest.roleName}」申请，正在等待处理。请留意飞书消息，也可点击刷新。
        </p>
      )}
      {approved && (
        <p className="mt-4 rounded-md border border-brand-surface-hover bg-brand-surface px-3 py-2 text-sm text-brand-ink">
          「{latest.roleName}」已同意开通{latest.grantStatus === 'succeeded' ? '，请刷新页面进入工作台。' : '，系统正在写入权限，请稍候刷新。'}
        </p>
      )}
      {rejected && (
        <p className="mt-4 rounded-md border border-warning-border bg-warning-surface px-3 py-2 text-sm text-warning">
          上次「{latest.roleName}」申请未通过。可以再次申请，或在飞书联系 {contacts.join('、')}。
        </p>
      )}

      {submitError && <p role="alert" className="mt-4 rounded-md bg-danger-surface px-3 py-2 text-sm text-danger">{submitError}</p>}

      {applying && meta?.canApply && (
        <form
          className="mt-5 space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <p className="text-sm font-medium text-ink-strong">选择要申请的角色</p>
          <div role="radiogroup" aria-label="申请角色" className="space-y-2">
            {(meta.roles.length ? meta.roles : []).map((role) => {
              const checked = selectedRole === role.code
              return (
                <label
                  key={role.code}
                  className={`flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 ${checked ? 'border-focus bg-brand-surface' : 'border-border hover:bg-surface-muted'}`}
                >
                  <input
                    type="radio"
                    name="access-role"
                    value={role.code}
                    checked={checked}
                    onChange={() => setSelectedRole(role.code)}
                    className="mt-1"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-ink-strong">{role.name}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted">{role.description}</span>
                  </span>
                </label>
              )
            })}
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
            >
              <Send size={15} />
              {submitting ? '提交中…' : '提交申请'}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => { setApplying(false); setSubmitError(null) }}
              className="inline-flex h-10 items-center justify-center rounded-md px-4 text-sm font-semibold text-text hover:bg-surface-muted"
            >
              取消
            </button>
          </div>
        </form>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        {!applying && meta?.canApply && (
          <button
            type="button"
            onClick={() => { setApplying(true); setSubmitError(null) }}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover"
          >
            <Send size={15} />申请权限
          </button>
        )}
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={refreshing}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-border-strong bg-white px-4 text-sm font-semibold text-text hover:bg-surface-muted disabled:opacity-50"
        >
          <RefreshCw size={15} />
          {refreshing ? '刷新中…' : '刷新页面'}
        </button>
      </div>
    </section>
  )
}
