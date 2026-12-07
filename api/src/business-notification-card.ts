export type NotificationTone = 'info' | 'success' | 'warning' | 'danger'

export function formatNotificationTime(value: Date | string | null | undefined) {
  if (!value) return '未记录'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '未记录'
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`
}

function detailUrl(value: string | null | undefined) {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch { return null }
}

export function buildBusinessNotificationCard(input: {
  title: string
  scope: string
  body: string
  recordLabel: string
  recordId: string | null | undefined
  createdAt: Date | string | null | undefined
  actionUrl?: string | null
  buttonLabel: string
  tone?: NotificationTone
  imageKey?: string | null
  fields?: Array<{ label: string; value: string }>
  sections?: Array<{ label: string; value: string }>
}) {
  const colors: Record<NotificationTone, string> = { info: 'blue', success: 'green', warning: 'orange', danger: 'red' }
  const elements: Array<Record<string, unknown>> = [
    { tag: 'div', element_id: 'notification_content', text: { tag: 'plain_text', content: input.body.trim() || '请查看详情了解本次更新。' } },
    { tag: 'div', element_id: 'notification_metadata', fields: [
      { is_short: false, text: { tag: 'plain_text', content: `${input.recordLabel}\n${input.recordId?.trim() || '未关联'}` } },
      { is_short: false, text: { tag: 'plain_text', content: `通知时间（北京时间）\n${formatNotificationTime(input.createdAt)}` } },
    ] },
  ]
  if (input.fields?.length) elements.splice(1, 0, {
    tag: 'div', element_id: 'business_fields', fields: input.fields.map((field) => ({
      is_short: true, text: { tag: 'plain_text', content: `${field.label}\n${field.value.trim() || '未填写'}` },
    })),
  })
  for (const section of input.sections ?? []) {
    if (section.value.trim()) elements.splice(elements.length - 1, 0, {
      tag: 'div', element_id: `section_${elements.length}`, text: { tag: 'plain_text', content: `${section.label}\n${section.value.trim()}` },
    })
  }
  if (input.imageKey) elements.unshift({
    tag: 'img', element_id: 'product_image', img_key: input.imageKey,
    alt: { tag: 'plain_text', content: '产品图片' }, scale_type: 'fit_horizontal', preview: true,
  })
  const url = detailUrl(input.actionUrl)
  if (url) {
    elements.push({
      tag: 'button', element_id: 'open_detail', text: { tag: 'plain_text', content: input.buttonLabel },
      type: 'primary_filled', width: 'fill', behaviors: [{ type: 'open_url', default_url: url }],
    })
  } else {
    elements.push({ tag: 'div', element_id: 'detail_unavailable', text: { tag: 'plain_text', content: '暂无法打开详情，请凭记录 ID 在系统中查询或联系管理员。' } })
  }
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: input.title },
      subtitle: { tag: 'plain_text', content: `尚达 PCM · ${input.scope}` },
      template: colors[input.tone ?? 'info'],
    },
    body: { direction: 'vertical', padding: '12px 12px 20px 12px', vertical_spacing: 'medium', elements },
  }
}
