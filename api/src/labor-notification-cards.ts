import { buildBusinessNotificationCard, formatNotificationTime, type NotificationTone } from './business-notification-card.js'

export const formatDate = formatNotificationTime
export const formatTitleDate = formatNotificationTime
export const MAX_REQUIREMENTS_LENGTH = 160

export function abbreviate(value: string, max: number) {
  const text = value.trim()
  return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`
}

type ProductInfo = { imageKey?: string | null; recordId: string; sku: string; material: string; style: string; actionUrl: string }

function productFields(input: ProductInfo, actorLabel: string, actor: string) {
  return [
    { label: 'SKU', value: input.sku },
    { label: '材质 · 款式', value: [input.material, input.style].map((part) => part.trim()).filter(Boolean).join(' · ') },
    { label: actorLabel, value: actor },
  ]
}

export function buildLaborReviewCard(input: ProductInfo & { quoter: string; submittedAt: Date | string; urgent?: boolean; imageUnavailable?: boolean }) {
  return buildBusinessNotificationCard({
    title: input.urgent ? '工费待审核（加急）' : '工费待审核',
    scope: '工费审核',
    body: `${input.urgent ? '报价员已加急提交工费。' : '报价员已提交工费，等待老板审核。'}\n下一步：请核对工费与版费，审核通过或填写原因退回。${input.imageUnavailable ? '\n产品图暂时无法读取，请进入工费详情核对。' : ''}`,
    tone: input.urgent ? 'danger' : 'info', imageKey: input.imageKey,
    fields: productFields(input, '报价员', input.quoter),
    recordLabel: '工费 ID', recordId: input.recordId, createdAt: input.submittedAt,
    actionUrl: input.actionUrl, buttonLabel: '查看工费',
  })
}

export function buildLaborOrderCreatedCard(input: ProductInfo & { salesperson: string; orderedAt: Date | string; requirements?: string | null }) {
  return buildBusinessNotificationCard({
    title: '工费待报价处理', scope: '工费审核',
    body: '工费已进入报价处理。\n下一步：请核对产品资料，完善工费后提交老板审核。',
    imageKey: input.imageKey, fields: productFields(input, '业务员', input.salesperson),
    sections: [{ label: '生产要求', value: abbreviate(input.requirements ?? '', MAX_REQUIREMENTS_LENGTH) }],
    recordLabel: '工费 ID', recordId: input.recordId, createdAt: input.orderedAt,
    actionUrl: input.actionUrl, buttonLabel: '查看工费',
  })
}

export const laborOutcomeNotificationTypes = ['labor.approve', 'labor.return', 'labor.return_to_follower', 'labor.supplier_contract'] as const
export type LaborOutcomeNotificationType = (typeof laborOutcomeNotificationTypes)[number]

export const outcomeCardCopy: Record<LaborOutcomeNotificationType, { title: string; subtitle: string; next: string; template: string; tone: NotificationTone; actorLabel: string; button: string }> = {
  'labor.approve': {
    title: '工费审核已通过', subtitle: '老板已审核通过工费。', next: '请查看审核结果，后续由采购员在合同下单工作台下发合同。',
    template: 'green', tone: 'success', actorLabel: '审核人', button: '查看工费',
  },
  'labor.return': {
    title: '工费已退回报价', subtitle: '老板已退回工费，等待报价员处理。', next: '请查看退回原因，完善工费资料后重新提交审核；抄送跟单可查看原因并协助补充资料。',
    template: 'orange', tone: 'warning', actorLabel: '审核人', button: '查看工费',
  },
  'labor.return_to_follower': {
    title: '工费已退回跟单', subtitle: '报价员已退回工费，等待跟单处理。', next: '请查看退回原因，补充跟单资料并按当前流程重新提交。',
    template: 'orange', tone: 'warning', actorLabel: '处理人', button: '查看工费',
  },
  'labor.supplier_contract': {
    title: '合同待下发供应商', subtitle: '工费审核已通过，流程进入合同下单。', next: '请核对合同资料并下发供应商合同。',
    template: 'blue', tone: 'info', actorLabel: '审核人', button: '查看合同',
  },
}

export function buildLaborOutcomeCard(input: ProductInfo & { kind: LaborOutcomeNotificationType; actor: string; actedAt: Date | string; reason?: string | null }) {
  const copy = outcomeCardCopy[input.kind]
  return buildBusinessNotificationCard({
    title: copy.title, scope: input.kind === 'labor.supplier_contract' ? '合同下单' : '工费审核',
    body: `${copy.subtitle}\n下一步：${copy.next}`, tone: copy.tone, imageKey: input.imageKey,
    fields: productFields(input, copy.actorLabel, input.actor),
    sections: [{ label: '原因', value: input.reason?.trim() ?? '' }],
    recordLabel: input.kind === 'labor.supplier_contract' ? '关联工费 ID' : '工费 ID',
    recordId: input.recordId, createdAt: input.actedAt, actionUrl: input.actionUrl, buttonLabel: copy.button,
  })
}
