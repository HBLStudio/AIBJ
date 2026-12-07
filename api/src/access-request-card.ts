export const ACCESS_REQUEST_CONTACT_NAMES = ['黄彬琳', '王沈翔'] as const
export const ACCESS_REQUEST_REVIEWER_NAME = '黄彬琳'

export const WEB_WORKSPACE_ROLE_CODES = ['super_admin', 'sales', 'quoter', 'design_dev', 'boss', 'purchaser', 'order_follower', 'workspace_reader', 'workspace_editor', 'labor_fee_reader', 'production_reader'] as const

export const REQUESTABLE_ROLES = [
  { code: 'sales', name: '业务员', description: '珠宝报价工作台，提交并跟进自己的报价' },
  { code: 'quoter', name: '报价员', description: '珠宝报价、工费审核和数据管理，审核报价并维护参考表' },
  { code: 'boss', name: '老板', description: '工费审核和仪表盘，审核工费并查看报价数量' },
  { code: 'purchaser', name: '采购员', description: '合同下单工作台，导出供应商合同' },
  { code: 'order_follower', name: '跟单员', description: '生产数据工作台，办理被指派生产单的跟单事项' },
] as const

export type RequestableRoleCode = (typeof REQUESTABLE_ROLES)[number]['code']

const ROLE_NAME_BY_CODE: Record<string, string> = Object.fromEntries(REQUESTABLE_ROLES.map((role) => [role.code, role.name]))

export function requestableRole(code: string) {
  return REQUESTABLE_ROLES.find((role) => role.code === code) ?? null
}

export function requestableRoleName(code: string) {
  if (['labor_fee_reader', 'production_reader', 'workspace_reader'].includes(code)) return '仅阅读'
  if (code === 'workspace_editor') return '可编辑'
  return ROLE_NAME_BY_CODE[code] ?? null
}

export function hasWebWorkspaceRole(codes: Array<string | null | undefined>) {
  return codes.some((code) => Boolean(code && (WEB_WORKSPACE_ROLE_CODES as readonly string[]).includes(code)))
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function formatDate(value: Date | string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(value)).replace(',', '')
}

export type AccessRequestCardInput = {
  requestId: string
  applicantName: string
  roleName: string
  createdAt: Date | string
}

export function buildAccessRequestCard(input: AccessRequestCardInput) {
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: '尚达 PCM 权限申请' },
      subtitle: { tag: 'plain_text', content: `${input.applicantName} 申请开通「${input.roleName}」` },
      template: 'orange',
    },
    body: {
      direction: 'vertical',
      padding: '12px 12px 20px 12px',
      vertical_spacing: 'medium',
      elements: [
        {
          tag: 'markdown',
          content: '有同事登录了尚达 PCM，但还没有工作台权限。请确认是否开通。',
        },
        {
          tag: 'div',
          text_size: 'normal',
          fields: [
            { is_short: true, text: { tag: 'plain_text', content: `申请人\n${input.applicantName}` } },
            { is_short: true, text: { tag: 'plain_text', content: `申请角色\n${input.roleName}` } },
            { is_short: true, text: { tag: 'plain_text', content: `申请时间\n${formatDate(input.createdAt)}` } },
          ],
        },
        {
          tag: 'column_set',
          flex_mode: 'bisect',
          background_style: 'default',
          horizontal_spacing: '8px',
          columns: [
            {
              tag: 'column',
              width: 'weighted',
              weight: 1,
              elements: [{
                tag: 'button',
                element_id: 'btn_approve',
                text: { tag: 'plain_text', content: '同意开通' },
                type: 'primary_filled',
                width: 'fill',
                confirm: {
                  title: { tag: 'plain_text', content: '确认同意开通？' },
                  text: { tag: 'plain_text', content: `将为 ${input.applicantName} 开通「${input.roleName}」` },
                },
                behaviors: [{ type: 'callback', value: { action: 'approve', requestId: input.requestId } }],
              }],
            },
            {
              tag: 'column',
              width: 'weighted',
              weight: 1,
              elements: [{
                tag: 'button',
                element_id: 'btn_reject',
                text: { tag: 'plain_text', content: '拒绝' },
                type: 'danger',
                width: 'fill',
                confirm: {
                  title: { tag: 'plain_text', content: '确认拒绝？' },
                  text: { tag: 'plain_text', content: `将拒绝 ${input.applicantName} 的「${input.roleName}」申请` },
                },
                behaviors: [{ type: 'callback', value: { action: 'reject', requestId: input.requestId } }],
              }],
            },
          ],
        },
      ],
    },
  }
}

export function buildAccessRequestResultCard(input: AccessRequestCardInput & { decision: 'approved' | 'rejected'; reviewerName?: string | null }) {
  const approved = input.decision === 'approved'
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: approved ? '已同意开通权限' : '已拒绝权限申请' },
      subtitle: { tag: 'plain_text', content: `${input.applicantName} · ${input.roleName}` },
      template: approved ? 'green' : 'red',
    },
    body: {
      direction: 'vertical',
      padding: '12px 12px 20px 12px',
      vertical_spacing: 'medium',
      elements: [
        {
          tag: 'markdown',
          content: approved
            ? `已同意为 **${input.applicantName}** 开通「**${input.roleName}**」。系统正在写入本地角色并通知申请人。`
            : `已拒绝 **${input.applicantName}** 的「**${input.roleName}**」申请，申请人会收到飞书通知。`,
        },
        {
          tag: 'div',
          fields: [
            { is_short: true, text: { tag: 'plain_text', content: `申请人\n${input.applicantName}` } },
            { is_short: true, text: { tag: 'plain_text', content: `申请角色\n${input.roleName}` } },
            { is_short: true, text: { tag: 'plain_text', content: `处理人\n${input.reviewerName || '未记录'}` } },
            { is_short: true, text: { tag: 'plain_text', content: `申请时间\n${formatDate(input.createdAt)}` } },
          ],
        },
      ],
    },
  }
}

export type CardActionDecision = 'approve' | 'reject'

export type ParsedCardAction = {
  eventId: string
  operatorUnionId: string
  requestId: string
  decision: CardActionDecision
}

export function parseCardActionTrigger(body: unknown): ParsedCardAction | null {
  const source = objectValue(body)
  const header = objectValue(source.header)
  const event = objectValue(source.event)
  const eventType = textValue(header.event_type ?? source.event_type ?? source.type)
  if (eventType !== 'card.action.trigger') return null
  const operator = objectValue(event.operator)
  const action = objectValue(event.action)
  let value: unknown = action.value
  if (typeof value === 'string') {
    try { value = JSON.parse(value) as unknown } catch { value = {} }
  }
  const payload = objectValue(value)
  const requestId = textValue(payload.requestId ?? payload.request_id)
  const decision = textValue(payload.action ?? payload.decision)
  const operatorUnionId = textValue(operator.union_id)
  const eventId = textValue(header.event_id ?? source.event_id)
  if (!requestId || (decision !== 'approve' && decision !== 'reject') || !operatorUnionId) return null
  return { eventId, operatorUnionId, requestId, decision }
}

export function cardActionResponse(toastType: 'success' | 'info' | 'error', content: string, card?: Record<string, unknown>) {
  return {
    toast: { type: toastType, content },
    ...(card ? { card: { type: 'raw', data: card } } : {}),
  }
}
