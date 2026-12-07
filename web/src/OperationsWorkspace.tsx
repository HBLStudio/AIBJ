import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { requestJson } from './apiClient'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { readableApiError } from './errorMessages'
import { normalizePersonnelWorkspaceScopes, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'
import { RetryDeadLetterDialog, type DeadLetterJob } from './OperationsDeadLetters'
import type { OperationsMetrics } from './OperationsHealthTab'
import {
  OperationsPeopleTab,
  PEOPLE_PAGE_SIZE,
  type ContactSyncStatus,
  type DefaultQuoterOption,
  type OperationsAccessRequest,
  type OperationsUser,
  type PeopleEmploymentFilter,
  type PeopleRoleFilter,
} from './OperationsPeopleTab'
import { OperationsRecordsTab } from './OperationsRecordsTab'
import { OperationsSettingsTab } from './OperationsSettingsTab'
import {
  OperationsMonitoringNavigation,
  initialOperationsTab,
  initialOperationsTasksSubTab,
  type OpsTab,
  type OpsTasksSubTab,
} from './OperationsMonitoringNavigation'
import { OperationsMonitoringTab } from './OperationsMonitoringTab'
import { OperationsTasksTab } from './OperationsTasksTab'
import {
  PERSONNEL_BATCH_SAVE_KEY,
  orderedPersonnelSaveSteps,
  personnelBatchErrorMessage,
  type PersonnelSaveChange,
} from './operationsPeopleSave'

type DeadLetterJobsResponse = { jobs: DeadLetterJob[]; total: number; page: number; pageSize: number }
type AdminJobState = { status: string; outboxStatus: string | null }

const DEAD_LETTER_PAGE_SIZE = 50
function readableError(reason: unknown) {
  return readableApiError(reason, '运维数据暂时不可用，请稍后重试。')
}

export function OperationsWorkspace() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tab = initialOperationsTab(searchParams.toString())
  const tasksSubTab = initialOperationsTasksSubTab(searchParams.toString())
  const [visited, setVisited] = useState<Set<OpsTab>>(() => new Set([tab]))

  const selectTab = (next: OpsTab, sub?: OpsTasksSubTab) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      if (next === 'monitor') params.delete('view')
      else params.set('view', next)
      if (next === 'tasks' && sub && sub !== 'queue') params.set('sub', sub)
      else params.delete('sub')
      return params
    })
  }

  const selectTasksSubTab = (next: OpsTasksSubTab) => {
    setSearchParams((current) => {
      const params = new URLSearchParams(current)
      params.set('view', 'tasks')
      if (next === 'queue') params.delete('sub')
      else params.set('sub', next)
      return params
    })
  }

  useEffect(() => { setVisited((current) => current.has(tab) ? current : new Set([...current, tab])) }, [tab])

  const [metrics, setMetrics] = useState<OperationsMetrics | null>(null)
  const [jobs, setJobs] = useState<DeadLetterJob[]>([])
  const [deadLetterTotal, setDeadLetterTotal] = useState(0)
  const [deadLetterPage, setDeadLetterPage] = useState(1)
  const [tasksRefreshSeq, setTasksRefreshSeq] = useState(0)
  const [auditRefreshSeq, setAuditRefreshSeq] = useState(0)
  const [settingsRefreshSeq, setSettingsRefreshSeq] = useState(0)
  const [users, setUsers] = useState<OperationsUser[]>([])
  const [userTotal, setUserTotal] = useState(0)
  const [userPage, setUserPage] = useState(1)
  const [userQuery, setUserQuery] = useState('')
  const [userStatus, setUserStatus] = useState<PeopleEmploymentFilter>('active')
  const [userRole, setUserRole] = useState<PeopleRoleFilter>('')
  const [defaultQuoterOptions, setDefaultQuoterOptions] = useState<DefaultQuoterOption[]>([])
  const [requests, setRequests] = useState<OperationsAccessRequest[]>([])
  const [pendingRequestCount, setPendingRequestCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null)
  const [jobToRetry, setJobToRetry] = useState<DeadLetterJob | null>(null)
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [savingUnionId, setSavingUnionId] = useState<string | null>(null)
  const [contactSync, setContactSync] = useState<ContactSyncStatus | null>(null)
  const [syncingContact, setSyncingContact] = useState(false)
  const [pendingDecision, setPendingDecision] = useState<{ request: OperationsAccessRequest; decision: 'approve' | 'reject' } | null>(null)
  const loadControllerRef = useRef<AbortController | null>(null)
  const retryControllerRef = useRef<AbortController | null>(null)
  const loadRequestVersionRef = useRef(0)
  const mountedRef = useRef(true)

  const invalidateLoad = useCallback(() => {
    loadControllerRef.current?.abort()
    loadRequestVersionRef.current++
  }, [])

  // Lightweight badge summary on mount so admins see pending access requests and dead-letter alerts from any tab.
  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      requestJson<{ total?: number }>('/api/admin/access-requests?status=pending&limit=1', { signal: controller.signal }).catch(() => null),
      requestJson<{ total?: number }>('/api/admin/dead-letter-jobs?limit=1&page=1', { signal: controller.signal }).catch(() => null),
    ]).then(([reqSummary, deadSummary]) => {
      if (controller.signal.aborted || !mountedRef.current) return
      if (typeof reqSummary?.total === 'number') setPendingRequestCount(reqSummary.total)
      if (typeof deadSummary?.total === 'number') setDeadLetterTotal(deadSummary.total)
    })
    return () => controller.abort()
  }, [])

  const loadHealth = useCallback(async (signal: AbortSignal) => {
    const [nextMetrics, nextJobs] = await Promise.all([
      requestJson<OperationsMetrics>('/api/admin/metrics', { signal }),
      requestJson<DeadLetterJobsResponse>(`/api/admin/dead-letter-jobs?limit=${DEAD_LETTER_PAGE_SIZE}&page=${deadLetterPage}`, { signal }),
    ])
    if (signal.aborted || !mountedRef.current) return
    setMetrics(nextMetrics)
    setJobs(nextJobs.jobs)
    setDeadLetterTotal(nextJobs.total)
    if (nextJobs.page !== deadLetterPage) setDeadLetterPage(nextJobs.page)
  }, [deadLetterPage])

  const loadPeople = useCallback(async (signal: AbortSignal) => {
    const params = new URLSearchParams({
      page: String(userPage),
      limit: String(PEOPLE_PAGE_SIZE),
      status: userStatus,
    })
    if (userQuery.trim()) params.set('q', userQuery.trim())
    if (userRole) params.set('role', userRole)
    const [nextUsers, nextRequests, nextContact] = await Promise.all([
      requestJson<{ users: OperationsUser[]; total: number; page: number; defaultQuoterOptions?: DefaultQuoterOption[] }>(`/api/admin/users?${params.toString()}`, { signal }),
      requestJson<{ requests: OperationsAccessRequest[] }>('/api/admin/access-requests?limit=50', { signal }),
      requestJson<ContactSyncStatus>('/api/admin/contact-sync', { signal }),
    ])
    if (signal.aborted || !mountedRef.current) return
    setUsers(nextUsers.users)
    setUserTotal(nextUsers.total)
    setDefaultQuoterOptions(nextUsers.defaultQuoterOptions ?? [])
    if (nextUsers.page !== userPage) setUserPage(nextUsers.page)
    setRequests(nextRequests.requests)
    setPendingRequestCount(nextRequests.requests.filter((item) => item.status === 'pending').length)
    setContactSync(nextContact)
  }, [userPage, userQuery, userRole, userStatus])

  const load = useCallback(async () => {
    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    const requestVersion = ++loadRequestVersionRef.current
    setError(null)
    if (tab === 'monitor') {
      setLoading(false)
      loadControllerRef.current = null
      return
    }
    if (tab === 'audit') {
      setAuditRefreshSeq((value) => value + 1)
      setLoading(false)
      if (loadControllerRef.current === controller) loadControllerRef.current = null
      return
    }
    if (tab === 'settings') {
      setSettingsRefreshSeq((value) => value + 1)
      setLoading(false)
      if (loadControllerRef.current === controller) loadControllerRef.current = null
      return
    }
    if (tab === 'tasks' && tasksSubTab !== 'queue') {
      setTasksRefreshSeq((value) => value + 1)
      setLoading(false)
      if (loadControllerRef.current === controller) loadControllerRef.current = null
      return
    }
    setLoading(true)
    try {
      if (tab === 'tasks') await loadHealth(controller.signal)
      else await loadPeople(controller.signal)
    } catch (reason) {
      if (controller.signal.aborted || requestVersion !== loadRequestVersionRef.current || !mountedRef.current) return
      setError(readableError(reason))
    } finally {
      if (loadControllerRef.current === controller) {
        loadControllerRef.current = null
        if (!controller.signal.aborted && requestVersion === loadRequestVersionRef.current && mountedRef.current) setLoading(false)
      }
    }
  }, [tab, tasksSubTab, loadHealth, loadPeople])

  useEffect(() => {
    mountedRef.current = true
    if ((tab === 'tasks' && tasksSubTab === 'queue') || tab === 'people') void load()
    else setLoading(false)
    return invalidateLoad
  }, [load, tab, tasksSubTab, userPage, userQuery, userRole, userStatus, invalidateLoad])

  useEffect(() => () => {
    mountedRef.current = false
    loadControllerRef.current?.abort()
    retryControllerRef.current?.abort()
  }, [])

  const retryJob = async () => {
    if (!jobToRetry) return
    const jobId = jobToRetry.id
    retryControllerRef.current?.abort()
    const controller = new AbortController()
    retryControllerRef.current = controller
    setRetryingJobId(jobId)
    setError(null)
    try {
      await runMutationWithReadReconciliation(
        () => requestJson(`/api/admin/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST', signal: controller.signal }),
        () => requestJson<AdminJobState>(`/api/admin/jobs/${encodeURIComponent(jobId)}`, { signal: controller.signal }),
        (state) => state.status !== 'dead_letter' && state.outboxStatus !== 'dead_letter',
      )
      if (controller.signal.aborted || !mountedRef.current) return
      await load()
      if (!controller.signal.aborted && mountedRef.current) setJobToRetry(null)
    } catch (reason) {
      if (controller.signal.aborted || !mountedRef.current) return
      setError(readableError(reason))
    } finally {
      if (retryControllerRef.current === controller) {
        retryControllerRef.current = null
        if (mountedRef.current) setRetryingJobId(null)
      }
    }
  }

  const changeUserQuery = useCallback((value: string) => {
    setUserQuery(value)
    setUserPage(1)
  }, [])

  const changeUserStatus = useCallback((value: PeopleEmploymentFilter) => {
    setUserStatus(value)
    setUserPage(1)
  }, [])

  const changeUserRole = useCallback((value: PeopleRoleFilter) => {
    setUserRole(value)
    setUserPage(1)
  }, [])

  const applyPersonnelSave = async (user: OperationsUser, changes: { roleCodes?: string[]; workspaceScopes?: PersonnelWorkspaceScopes; defaultQuoterUnionId?: string | null }) => {
    let nextUser = user
    if (changes.roleCodes !== undefined || changes.workspaceScopes !== undefined) {
      const payload = await requestJson<{ user: OperationsUser }>(`/api/admin/users/${encodeURIComponent(user.unionId)}/role`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ roleCodes: changes.roleCodes ?? user.roles.map((role) => role.code), workspaceScopes: changes.workspaceScopes }),
      })
      if (!mountedRef.current) return nextUser
      nextUser = {
        ...nextUser,
        roles: payload.user.roles,
        workspaceScopes: normalizePersonnelWorkspaceScopes(payload.user.workspaceScopes),
        isActive: payload.user.isActive ?? nextUser.isActive,
      }
      setUsers((current) => current.map((item) => item.unionId === nextUser.unionId ? nextUser : item))
      const eligible = nextUser.isActive && nextUser.roles.some((role) => role.code === 'quoter' || role.code === 'super_admin')
      setDefaultQuoterOptions((current) => {
        const exists = current.some((item) => item.unionId === nextUser.unionId)
        if (eligible) {
          const option = { unionId: nextUser.unionId, name: nextUser.name, avatarUrl: nextUser.avatarUrl }
          if (exists) return current.map((item) => item.unionId === nextUser.unionId ? option : item)
          return [...current, option].sort((left, right) => left.name.localeCompare(right.name, 'zh') || left.unionId.localeCompare(right.unionId))
        }
        return exists ? current.filter((item) => item.unionId !== nextUser.unionId) : current
      })
    }
    if (changes.defaultQuoterUnionId !== undefined) {
      const payload = await requestJson<{ user: OperationsUser }>(`/api/admin/users/${encodeURIComponent(user.unionId)}/default-quoter`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ defaultQuoterUnionId: changes.defaultQuoterUnionId }),
      })
      if (!mountedRef.current) return nextUser
      nextUser = { ...nextUser, defaultQuoter: payload.user.defaultQuoter }
      setUsers((current) => current.map((item) => item.unionId === nextUser.unionId ? nextUser : item))
    }
    return nextUser
  }

  const savePersonnelChanges = async (changes: PersonnelSaveChange[]) => {
    if (!changes.length) return
    setSavingUnionId(changes.length === 1 ? changes[0].user.unionId : PERSONNEL_BATCH_SAVE_KEY)
    setError(null)
    const latestUsers = new Map(changes.map((item) => [item.user.unionId, item.user as OperationsUser]))
    const failedByUnion = new Map<string, { name: string; reasons: string[] }>()
    const succeeded = new Set<string>()
    const markFailed = (unionId: string, name: string, reason: unknown) => {
      const current = failedByUnion.get(unionId) ?? { name, reasons: [] }
      current.reasons.push(readableError(reason))
      failedByUnion.set(unionId, current)
    }
    try {
      const steps = orderedPersonnelSaveSteps(changes)
      for (const item of steps.roles) {
        if (!mountedRef.current) return
        const currentUser = latestUsers.get(item.user.unionId) ?? item.user as OperationsUser
        try {
          const nextUser = await applyPersonnelSave(currentUser, { roleCodes: item.roleCodes, workspaceScopes: item.workspaceScopes })
          latestUsers.set(item.user.unionId, nextUser)
          succeeded.add(item.user.unionId)
        } catch (reason) {
          markFailed(item.user.unionId, item.user.name, reason)
        }
      }
      for (const item of steps.quoters) {
        if (!mountedRef.current) return
        const currentUser = latestUsers.get(item.user.unionId) ?? item.user as OperationsUser
        try {
          const nextUser = await applyPersonnelSave(currentUser, { defaultQuoterUnionId: item.defaultQuoterUnionId })
          latestUsers.set(item.user.unionId, nextUser)
          succeeded.add(item.user.unionId)
        } catch (reason) {
          markFailed(item.user.unionId, item.user.name, reason)
        }
      }
      if (!mountedRef.current) return
      const failed = [...failedByUnion.values()].map((item) => ({ name: item.name, reason: item.reasons.join('；') }))
      const savedCount = [...succeeded].filter((unionId) => !failedByUnion.has(unionId)).length
      const message = personnelBatchErrorMessage(savedCount, failed)
      if (message) setError(message)
    } finally {
      if (mountedRef.current) setSavingUnionId(null)
    }
  }

  const runContactSync = async () => {
    setSyncingContact(true)
    setError(null)
    try {
      await requestJson('/api/admin/contact-sync', { method: 'POST' })
      if (!mountedRef.current) return
      await load()
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableError(reason))
    } finally {
      if (mountedRef.current) setSyncingContact(false)
    }
  }

  const confirmAccessDecision = async () => {
    if (!pendingDecision) return
    const { request, decision } = pendingDecision
    setReviewingId(request.id)
    setError(null)
    try {
      await requestJson(`/api/admin/access-requests/${encodeURIComponent(request.id)}/review`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision }),
      })
      if (!mountedRef.current) return
      setPendingDecision(null)
      await load()
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableError(reason))
    } finally {
      if (mountedRef.current) setReviewingId(null)
    }
  }

  const deadLetterPageCount = Math.max(1, Math.ceil(deadLetterTotal / DEAD_LETTER_PAGE_SIZE))
  const userPageCount = Math.max(1, Math.ceil(userTotal / PEOPLE_PAGE_SIZE))

  return <section className="min-w-0 space-y-4" aria-label="运维中心">
    <OperationsMonitoringNavigation
      tab={tab}
      onSelect={(next) => selectTab(next)}
      loading={loading}
      onRefresh={() => void load()}
      badges={{ tasks: deadLetterTotal, people: pendingRequestCount }}
    />
    {error && ((tab === 'tasks' && tasksSubTab === 'queue') || tab === 'people') && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-sm text-danger"><span>{error}</span><button type="button" onClick={() => void load()} title="重试加载" aria-label="重试加载" className="grid size-8 shrink-0 place-items-center rounded-md border border-[#e6aa9c] bg-white hover:bg-danger-surface"><RotateCcw size={14} /></button></div>}
    <div role="tabpanel" id="operations-panel-monitor" aria-labelledby="operations-tab-monitor" hidden={tab !== 'monitor'}>
      {(visited.has('monitor') || tab === 'monitor') && <OperationsMonitoringTab active={tab === 'monitor'} onOpenTasks={() => selectTab('tasks', 'queue')} />}
    </div>
    <div role="tabpanel" id="operations-panel-tasks" aria-labelledby="operations-tab-tasks" hidden={tab !== 'tasks'}>
      {(visited.has('tasks') || tab === 'tasks') && <OperationsTasksTab
        subTab={tasksSubTab}
        onSubTabChange={selectTasksSubTab}
        metrics={metrics}
        jobs={jobs}
        deadLetterTotal={deadLetterTotal}
        deadLetterPage={deadLetterPage}
        deadLetterPageCount={deadLetterPageCount}
        loading={loading}
        retryingJobId={retryingJobId}
        refreshSeq={tasksRefreshSeq}
        onSelectJob={setJobToRetry}
        onPreviousPage={() => setDeadLetterPage((value) => Math.max(1, value - 1))}
        onNextPage={() => setDeadLetterPage((value) => Math.min(deadLetterPageCount, value + 1))}
      />}
    </div>
    <div role="tabpanel" id="operations-panel-audit" aria-labelledby="operations-tab-audit" hidden={tab !== 'audit'}>
      {tab === 'audit' && <OperationsRecordsTab refreshSeq={auditRefreshSeq} />}
    </div>
    <div role="tabpanel" id="operations-panel-people" aria-labelledby="operations-tab-people" hidden={tab !== 'people'}>
      {(visited.has('people') || tab === 'people') && <OperationsPeopleTab
        active={tab === 'people'}
        users={users}
        userTotal={userTotal}
        userPage={userPage}
        userPageCount={userPageCount}
        userQuery={userQuery}
        userStatus={userStatus}
        userRole={userRole}
        defaultQuoterOptions={defaultQuoterOptions}
        requests={requests}
        loading={loading}
        reviewingId={reviewingId}
        savingUnionId={savingUnionId}
        contactSync={contactSync}
        syncingContact={syncingContact}
        pendingDecision={pendingDecision}
        onDecide={(request, decision) => setPendingDecision({ request, decision })}
        onCancelDecision={() => setPendingDecision(null)}
        onConfirmDecision={() => void confirmAccessDecision()}
        onSavePeople={(changes) => void savePersonnelChanges(changes)}
        onSyncContact={() => void runContactSync()}
        onUserQueryChange={changeUserQuery}
        onUserStatusChange={changeUserStatus}
        onUserRoleChange={changeUserRole}
        onUserPreviousPage={() => setUserPage((value) => Math.max(1, value - 1))}
        onUserNextPage={() => setUserPage((value) => Math.min(userPageCount, value + 1))}
      />}
    </div>
    <div role="tabpanel" id="operations-panel-settings" aria-labelledby="operations-tab-settings" hidden={tab !== 'settings'}>
      {(visited.has('settings') || tab === 'settings') && <OperationsSettingsTab refreshSeq={settingsRefreshSeq} />}
    </div>
    <RetryDeadLetterDialog job={jobToRetry} retrying={retryingJobId !== null} onClose={() => setJobToRetry(null)} onConfirm={() => void retryJob()} />
  </section>
}
