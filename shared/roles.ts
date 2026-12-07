export const PERSONNEL_ROLES = [
  { code: 'super_admin', name: '超级管理员' },
  { code: 'quoter', name: '报价员' },
  { code: 'design_dev', name: '设计开发' },
  { code: 'sales', name: '业务员' },
  { code: 'boss', name: '老板' },
  { code: 'purchaser', name: '采购员' },
  { code: 'order_follower', name: '跟单员' },
  { code: 'production_closer', name: '生产结单审核' },
  { code: 'workspace_reader', name: '工作台只读' },
  { code: 'workspace_editor', name: '工作台编辑' },
] as const

export type PersonnelRoleCode = (typeof PERSONNEL_ROLES)[number]['code']
export type PersonnelRoleName = (typeof PERSONNEL_ROLES)[number]['name']

export const PERSONNEL_ROLE_CODES: Record<string, PersonnelRoleCode> = Object.fromEntries(
  PERSONNEL_ROLES.map((role) => [role.name, role.code]),
)

// Feishu's personnel table may retain the pre-rename display label for existing users.
PERSONNEL_ROLE_CODES['确认工费只读'] = 'workspace_reader'
PERSONNEL_ROLE_CODES['工费审核只读'] = 'workspace_reader'
PERSONNEL_ROLE_CODES['生产数据只读'] = 'workspace_reader'
PERSONNEL_ROLE_CODES['仅阅读'] = 'workspace_reader'
PERSONNEL_ROLE_CODES['可编辑'] = 'workspace_editor'

const legacyRoleCodes: Record<string, PersonnelRoleCode> = {
  labor_fee_reader: 'workspace_reader',
  production_reader: 'workspace_reader',
}

export function personnelRoleByCode(code: string) {
  return PERSONNEL_ROLES.find((role) => role.code === (legacyRoleCodes[code] ?? code)) ?? null
}

export function personnelRoleByName(name: string) {
  const code = PERSONNEL_ROLE_CODES[name]
  return code ? personnelRoleByCode(code) : null
}

export function isPersonnelRoleCode(code: string): code is PersonnelRoleCode {
  return PERSONNEL_ROLES.some((role) => role.code === code)
}

export function normalizePersonnelRoleCodes(codes: readonly string[]): PersonnelRoleCode[] {
  const seen = new Set<PersonnelRoleCode>()
  for (const code of codes) {
    const normalized = legacyRoleCodes[code] ?? code
    if (isPersonnelRoleCode(normalized)) seen.add(normalized)
  }
  return PERSONNEL_ROLES.filter((role) => seen.has(role.code)).map((role) => role.code)
}

export function parsePersonnelRoleCodes(codes: unknown): PersonnelRoleCode[] | null {
  if (!Array.isArray(codes)) return null
  const unique: string[] = []
  const seen = new Set<string>()
  for (const item of codes) {
    if (typeof item !== 'string') return null
    const code = legacyRoleCodes[item.trim()] ?? item.trim()
    if (!code) continue
    if (!isPersonnelRoleCode(code)) return null
    if (!seen.has(code)) {
      seen.add(code)
      unique.push(code)
    }
  }
  return normalizePersonnelRoleCodes(unique)
}

export function personnelRoleNames(codes: readonly string[]) {
  return normalizePersonnelRoleCodes(codes).map((code) => personnelRoleByCode(code)!.name)
}
