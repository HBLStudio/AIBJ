import { formatNotificationTime } from './business-notification-card.js'

export type ProductionCloseDecision = 'approve' | 'reject'

type ProductionCloseCardField = { label: string; value: string }

export type ProductionCloseCardAction = {
  eventId: string
  operatorUnionId: string
  orderId: string
  notificationId: string
  decision: ProductionCloseDecision
  reason: string
}

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function detailUrl(value: string | null | undefined) {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

function detailButton(url: string | null, label = '查看生产单') {
  if (!url) return null
  return {
    tag: 'button',
    name: 'open_production_order',
    text: { tag: 'plain_text', content: label },
    type: 'default',
    width: 'fill',
    behaviors: [{ type: 'open_url', default_url: url }],
  }
}

function requestFields(fields: ProductionCloseCardField[], requesterName: string, createdAt: Date | string) {
  return [
    ...fields.filter((field) => field.value.trim()),
    { label: '申请人', value: requesterName || '未记录' },
    { label: '申请时间（北京时间）', value: formatNotificationTime(createdAt) },
  ]
}

export function buildProductionCloseRequestCard(input: {
  notificationId: string
  orderId: string
  recordId: string
  body: string
  createdAt: Date | string
  requesterName?: string | null
  fields?: ProductionCloseCardField[]
  actionUrl?: string | null
}) {
  const url = detailUrl(input.actionUrl)
  const elements: Array<Record<string, unknown>> = [
    {
      tag: 'div',
      element_id: 'close_request_content',
      text: { tag: 'plain_text', content: input.body.trim() || '跟单员已提交结单申请，请核对后处理。' },
    },
    {
      tag: 'div',
      element_id: 'close_request_metadata',
      fields: requestFields(input.fields ?? [], input.requesterName?.trim() || '跟单员', input.createdAt).map((field) => ({
        is_short: true,
        text: { tag: 'plain_text', content: `${field.label}\n${field.value}` },
      })),
    },
    {
      tag: 'form',
      name: 'production_close_form',
      element_id: 'close_review_form',
      elements: [
        {
          tag: 'markdown',
          content: '**审核意见**：通过时选填；拒绝时必填，跟单员会在结果通知中看到原因。',
        },
        {
          tag: 'input',
          name: 'reason',
          input_type: 'multiline_text',
          rows: 3,
          max_length: 1000,
          placeholder: { tag: 'plain_text', content: '填写审核说明或拒绝原因' },
        },
        {
          tag: 'column_set',
          flex_mode: 'bisect',
          horizontal_spacing: '8px',
          columns: [
            {
              tag: 'column',
              width: 'weighted',
              weight: 1,
              elements: [{
                tag: 'button',
                name: 'approve_close',
                element_id: 'btn_approve_close',
                text: { tag: 'plain_text', content: '通过结单' },
                type: 'primary_filled',
                width: 'fill',
                form_action_type: 'submit',
                confirm: {
                  title: { tag: 'plain_text', content: '确认通过结单？' },
                  text: { tag: 'plain_text', content: '通过后生产流程立即结束，关联工费和合同归入各自结单视图。' },
                },
                behaviors: [{
                  type: 'callback',
                  value: {
                    kind: 'production_close_review',
                    decision: 'approve',
                    orderId: input.orderId,
                    notificationId: input.notificationId,
                  },
                }],
              }],
            },
            {
              tag: 'column',
              width: 'weighted',
              weight: 1,
              elements: [{
                tag: 'button',
                name: 'reject_close',
                element_id: 'btn_reject_close',
                text: { tag: 'plain_text', content: '拒绝结单' },
                type: 'danger',
                width: 'fill',
                form_action_type: 'submit',
                confirm: {
                  title: { tag: 'plain_text', content: '确认拒绝结单？' },
                  text: { tag: 'plain_text', content: '拒绝后生产单保持原流程，请确认上方已填写拒绝原因。' },
                },
                behaviors: [{
                  type: 'callback',
                  value: {
                    kind: 'production_close_review',
                    decision: 'reject',
                    orderId: input.orderId,
                    notificationId: input.notificationId,
                  },
                }],
              }],
            },
          ],
        },
      ],
    },
  ]
  const button = detailButton(url)
  if (button) elements.push(button)
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: '生产单待审核结单' },
      subtitle: { tag: 'plain_text', content: `尚达 PCM · 生产流程 · ${input.recordId || '结单申请'}` },
      template: 'orange',
    },
    body: {
      direction: 'vertical',
      padding: '12px 12px 20px 12px',
      vertical_spacing: 'medium',
      elements,
    },
  }
}

export function buildProductionCloseResultCard(input: {
  decision: ProductionCloseDecision | 'stale'
  recordId: string
  sku?: string | null
  requesterName?: string | null
  reviewerName?: string | null
  reviewedAt?: Date | string | null
  reason?: string | null
  actionUrl?: string | null
}) {
  const approved = input.decision === 'approve'
  const stale = input.decision === 'stale'
  const fields = [
    { label: '生产单编号', value: input.recordId || '未关联' },
    ...(input.sku?.trim() ? [{ label: 'SKU', value: input.sku.trim() }] : []),
    ...(input.requesterName?.trim() ? [{ label: '申请人', value: input.requesterName.trim() }] : []),
    ...(input.reviewerName?.trim() ? [{ label: '处理人', value: input.reviewerName.trim() }] : []),
    ...(input.reviewedAt ? [{ label: '处理时间（北京时间）', value: formatNotificationTime(input.reviewedAt) }] : []),
  ]
  const elements: Array<Record<string, unknown>> = [{
    tag: 'div',
    element_id: 'close_result_content',
    text: {
      tag: 'plain_text',
      content: stale
        ? '该结单申请已处理或当前状态已变化，请打开生产单核对最新结果。'
        : approved
          ? '结单申请已通过，生产流程已结束，关联工费和合同已归入各自结单视图。'
          : '结单申请已拒绝，生产单保持原流程，跟单员可完善资料后重新申请。',
    },
  }, {
    tag: 'div',
    element_id: 'close_result_metadata',
    fields: fields.map((field) => ({
      is_short: true,
      text: { tag: 'plain_text', content: `${field.label}\n${field.value}` },
    })),
  }]
  if (input.reason?.trim()) elements.push({
    tag: 'div',
    element_id: 'close_result_reason',
    text: { tag: 'plain_text', content: `审核意见\n${input.reason.trim()}` },
  })
  const button = detailButton(detailUrl(input.actionUrl))
  if (button) elements.push(button)
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: {
        tag: 'plain_text',
        content: stale ? '结单申请已处理' : approved ? '生产单已结单' : '结单申请已拒绝',
      },
      subtitle: { tag: 'plain_text', content: `尚达 PCM · 生产流程 · ${input.recordId || '结单申请'}` },
      template: stale ? 'grey' : approved ? 'green' : 'red',
    },
    body: {
      direction: 'vertical',
      padding: '12px 12px 20px 12px',
      vertical_spacing: 'medium',
      elements,
    },
  }
}

function cardActionValue(body: unknown) {
  const source = objectValue(body)
  const header = objectValue(source.header)
  const event = objectValue(source.event)
  const action = objectValue(event.action)
  let value: unknown = action.value
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown
    } catch {
      value = {}
    }
  }
  return { header, event, action, value: objectValue(value) }
}

export function isProductionCloseCardAction(body: unknown) {
  const { header, value } = cardActionValue(body)
  const eventType = textValue(header.event_type ?? objectValue(body).event_type ?? objectValue(body).type)
  if (eventType !== 'card.action.trigger') return false
  return textValue(value.kind) === 'production_close_review' || textValue(value.action) === 'production_close_review'
}

export function parseProductionCloseCardAction(body: unknown): ProductionCloseCardAction | null {
  if (!isProductionCloseCardAction(body)) return null
  const { header, event, action, value } = cardActionValue(body)
  const operator = objectValue(event.operator)
  const formValue = objectValue(action.form_value ?? action.formValue)
  const decisionText = textValue(value.decision ?? value.action)
  const decision = decisionText === 'approve' || decisionText === 'reject' ? decisionText : null
  const orderId = textValue(value.orderId ?? value.order_id)
  const notificationId = textValue(value.notificationId ?? value.notification_id)
  const operatorUnionId = textValue(operator.union_id)
  if (!decision || !orderId || !notificationId || !operatorUnionId) return null
  return {
    eventId: textValue(header.event_id ?? objectValue(body).event_id),
    operatorUnionId,
    orderId,
    notificationId,
    decision,
    reason: textValue(formValue.reason ?? formValue.close_reason ?? value.reason),
  }
}
