import type { AppConfig } from '../../shared/config.js'
import { fetchWithTimeout } from '../../shared/http.js'
import { getTenantAccessToken } from './feishu-auth.js'
import { parseFeishuJson } from './feishu-json.js'

const FEISHU_API = 'https://open.feishu.cn/open-apis'
const MAX_PAGES = 200

export type ContactUserStatus = {
  is_activated?: boolean
  is_resigned?: boolean
  is_exited?: boolean
  is_unjoin?: boolean
  is_frozen?: boolean
}

export type ContactUser = {
  unionId: string
  name: string
  avatarUrl: string | null
  status: ContactUserStatus
}

export type ContactUserLookup =
  | { status: 'found'; user: ContactUser }
  | { status: 'not_found' }
  | { status: 'forbidden' }

type ContactPage<T> = { items: T[]; hasMore: boolean; pageToken: string | null }

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function textValue(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function boolValue(value: unknown) {
  return value === true
}

async function requestContact<T>(config: AppConfig, path: string, query: Record<string, string | undefined> = {}) {
  const { tenant_access_token } = await getTenantAccessToken(config)
  const url = new URL(`${FEISHU_API}${path}`)
  url.searchParams.set('user_id_type', 'union_id')
  for (const [key, value] of Object.entries(query)) {
    if (value) url.searchParams.set(key, value)
  }
  const response = await fetchWithTimeout(url, {
    headers: { authorization: `Bearer ${tenant_access_token}` },
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  return parseFeishuJson<T>(response, {
    dataObject: true,
    missingDataCode: 'feishu_contact_response_missing_data',
    invalidResponseCode: `feishu_contact_response_invalid_${response.status}`,
    requestFailedCode: `feishu_contact_request_failed_${response.status}`,
  })
}

async function paginate<T>(loadPage: (pageToken: string | undefined) => Promise<ContactPage<T>>) {
  const items: T[] = []
  let pageToken: string | undefined
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const current = await loadPage(pageToken)
    items.push(...current.items)
    if (!current.hasMore || !current.pageToken) break
    pageToken = current.pageToken
  }
  return items
}

function parseStatus(value: unknown): ContactUserStatus {
  const status = isObject(value) ? value : {}
  return {
    is_activated: boolValue(status.is_activated),
    is_resigned: boolValue(status.is_resigned),
    is_exited: boolValue(status.is_exited),
    is_unjoin: boolValue(status.is_unjoin),
    is_frozen: boolValue(status.is_frozen),
  }
}

function parseAvatar(value: unknown) {
  if (typeof value === 'string') return textValue(value)
  if (!isObject(value)) return null
  return textValue(value.avatar_72) ?? textValue(value.avatar_240) ?? textValue(value.avatar_640) ?? textValue(value.avatar_origin)
}

export function parseContactUser(value: unknown): ContactUser | null {
  if (!isObject(value)) return null
  const unionId = textValue(value.union_id)
  if (!unionId) return null
  return {
    unionId,
    name: textValue(value.name) ?? textValue(value.en_name) ?? unionId,
    avatarUrl: parseAvatar(value.avatar) ?? parseAvatar(value.avatar_url) ?? parseAvatar(value.avatarUrl),
    status: parseStatus(value.status),
  }
}

export function isContactUserEmployed(user: { status?: ContactUserStatus | null }) {
  const status = user.status
  if (!status) return false
  if (status.is_resigned || status.is_exited || status.is_unjoin) return false
  return status.is_activated === true
}

function pageMeta(data: Record<string, unknown>) {
  return {
    hasMore: data.has_more === true,
    pageToken: textValue(data.page_token),
  }
}

async function listScopeIds(config: AppConfig) {
  const departmentIds = new Set<string>()
  const userIds = new Set<string>()
  await paginate(async (pageToken) => {
    const data = await requestContact<Record<string, unknown>>(config, '/contact/v3/scopes', {
      page_size: '100',
      page_token: pageToken,
      department_id_type: 'open_department_id',
    })
    const departments = Array.isArray(data.department_ids) ? data.department_ids : []
    const users = Array.isArray(data.user_ids) ? data.user_ids : []
    for (const id of departments) {
      const value = textValue(id)
      if (value) departmentIds.add(value)
    }
    for (const id of users) {
      const value = textValue(id)
      if (value) userIds.add(value)
    }
    return { items: [null], ...pageMeta(data) }
  })
  return { departmentIds, userIds }
}

async function listChildDepartments(config: AppConfig, departmentId: string) {
  return paginate(async (pageToken) => {
    const data = await requestContact<Record<string, unknown>>(
      config,
      `/contact/v3/departments/${encodeURIComponent(departmentId)}/children`,
      {
        department_id_type: 'open_department_id',
        fetch_child: 'false',
        page_size: '50',
        page_token: pageToken,
      },
    )
    const items = Array.isArray(data.items) ? data.items : []
    const ids: string[] = []
    for (const item of items) {
      if (!isObject(item)) continue
      const id = textValue(item.open_department_id) ?? textValue(item.department_id)
      if (id) ids.push(id)
    }
    return { items: ids, ...pageMeta(data) }
  })
}

async function listDepartmentUsers(config: AppConfig, departmentId: string) {
  return paginate(async (pageToken) => {
    const data = await requestContact<Record<string, unknown>>(config, '/contact/v3/users/find_by_department', {
      department_id: departmentId,
      department_id_type: 'open_department_id',
      page_size: '50',
      page_token: pageToken,
    })
    const items = Array.isArray(data.items) ? data.items : []
    const users: ContactUser[] = []
    for (const item of items) {
      const user = parseContactUser(item) ?? (isObject(item) ? parseContactUser(item.user) : null)
      if (user) users.push(user)
    }
    return { items: users, ...pageMeta(data) }
  })
}

async function collectDepartmentIds(config: AppConfig, roots: Iterable<string>) {
  const pending = [...roots]
  const seen = new Set<string>()
  while (pending.length) {
    const departmentId = pending.pop()
    if (!departmentId || seen.has(departmentId)) continue
    seen.add(departmentId)
    const children = await listChildDepartments(config, departmentId)
    for (const child of children) {
      if (!seen.has(child)) pending.push(child)
    }
  }
  return seen
}

function isNotFoundEnvelope(status: number, code: unknown, message: string) {
  if (status === 404) return true
  if (code === 41004 || code === 99991400 || code === 99991668) return true
  return /not exist|does not exist|user not found|不存在/i.test(message)
}

function isForbiddenEnvelope(status: number, code: unknown, message: string) {
  if (status === 403) return true
  if (code === 41050 || code === 99991661 || code === 99991663 || code === 99991672) return true
  return /permission|no access|无权|权限/i.test(message)
}

export async function lookupContactUser(config: AppConfig, unionId: string): Promise<ContactUserLookup> {
  const { tenant_access_token } = await getTenantAccessToken(config)
  const url = new URL(`${FEISHU_API}/contact/v3/users/${encodeURIComponent(unionId)}`)
  url.searchParams.set('user_id_type', 'union_id')
  const response = await fetchWithTimeout(url, {
    headers: { authorization: `Bearer ${tenant_access_token}` },
  }, config.EXTERNAL_REQUEST_TIMEOUT_MS)
  let raw: unknown
  try {
    raw = JSON.parse(await response.text())
  } catch (error) {
    throw new Error(`feishu_contact_response_invalid_${response.status}`, { cause: error })
  }
  const envelope = isObject(raw) ? raw : {}
  const message = textValue(envelope.msg) ?? ''
  if (isNotFoundEnvelope(response.status, envelope.code, message)) return { status: 'not_found' }
  if (isForbiddenEnvelope(response.status, envelope.code, message)) return { status: 'forbidden' }
  if (!response.ok || (typeof envelope.code === 'number' && envelope.code !== 0)) {
    throw new Error(message || `feishu_contact_request_failed_${response.status}`)
  }
  const user = parseContactUser(isObject(envelope.data) ? envelope.data.user : null)
  if (!user) throw new Error('feishu_contact_user_invalid')
  return { status: 'found', user }
}

export async function listEmployedContactUsers(config: AppConfig) {
  const { departmentIds: scopeDepartments, userIds: scopeUsers } = await listScopeIds(config)
  const employed = new Map<string, ContactUser>()
  const addEmployed = (user: ContactUser | null) => {
    if (!user || !isContactUserEmployed(user)) return
    employed.set(user.unionId, user)
  }

  const departments = await collectDepartmentIds(config, scopeDepartments)
  for (const departmentId of departments) {
    const users = await listDepartmentUsers(config, departmentId)
    for (const user of users) addEmployed(user)
  }

  for (const unionId of scopeUsers) {
    if (employed.has(unionId)) continue
    const lookup = await lookupContactUser(config, unionId)
    if (lookup.status === 'found') addEmployed(lookup.user)
  }

  return employed
}
