

export function formatDate(value: Date | string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value))
}


export function formatTitleDate(value: Date | string) {
  return formatDate(value).replace('/', '-').replace(',', '')
}


export const MAX_REQUIREMENTS_LENGTH = 160


export function abbreviate(value: string, max: number) {
  const text = value.trim()
  if (text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1))}…`
}


export function buildLaborReviewCard(input: {
  imageKey?: string | null
  recordId: string
  sku: string
  material: string
  style: string
  quoter: string
  submittedAt: Date | string
  actionUrl: string
  urgent?: boolean
}) {
  const materialStyle = [input.material, input.style].map((part) => part.trim()).filter(Boolean).join(' · ')
  const elements: Array<Record<string, unknown>> = []
  if (input.imageKey) {
    elements.push({
      tag: 'img', element_id: 'product_image', img_key: input.imageKey,
      alt: { tag: 'plain_text', content: '产品图片' }, scale_type: 'fit_horizontal', preview: true,
    })
  }
  elements.push({
    tag: 'div', element_id: 'labor_info', text_size: 'heading', fields: [
      { is_short: true, text: { tag: 'lark_md', content: `SKU\n<text_tag color='blue'>${input.sku || '未填写'}</text_tag>` } },
      { is_short: true, text: { tag: 'lark_md', content: `材质·款式\n<text_tag color='green'>${materialStyle || '未填写'}</text_tag>` } },
      { is_short: true, text: { tag: 'plain_text', content: `报价员\n${input.quoter || '未填写'}` } },
      { is_short: true, text: { tag: 'plain_text', content: `提交日期\n${formatDate(input.submittedAt)}` } },
    ],
  })
  elements.push({
    tag: 'button', element_id: 'open_labor', text: { tag: 'plain_text', content: '查看工费' }, type: 'primary_filled', width: 'fill',
    behaviors: [{ type: 'open_url', default_url: input.actionUrl }],
  })
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: `${input.urgent ? '工费待审核（加急）' : '工费待审核'} · ${formatTitleDate(input.submittedAt)} · ${input.recordId}` },
      subtitle: { tag: 'plain_text', content: input.urgent ? '报价员已加急提交工费，请尽快处理' : '报价员已提交工费，请及时处理' },
      template: input.urgent ? 'red' : 'orange',
    },
    body: { direction: 'vertical', padding: '12px 12px 20px 12px', vertical_spacing: 'medium', elements },
  }
}


export function buildLaborOrderCreatedCard(input: {
  imageKey?: string | null
  recordId: string
  sku: string
  material: string
  style: string
  salesperson: string
  orderedAt: Date | string
  requirements?: string | null
  actionUrl: string
}) {
  const materialStyle = [input.material, input.style].map((part) => part.trim()).filter(Boolean).join(' · ')
  const requirements = input.requirements?.trim() ? abbreviate(input.requirements, MAX_REQUIREMENTS_LENGTH) : ''
  const elements: Array<Record<string, unknown>> = []
  if (input.imageKey) {
    elements.push({
      tag: 'img', element_id: 'product_image', img_key: input.imageKey,
      alt: { tag: 'plain_text', content: '产品图片' }, scale_type: 'fit_horizontal', preview: true,
    })
  }
  elements.push({
    tag: 'div', element_id: 'labor_info', text_size: 'heading', fields: [
      { is_short: true, text: { tag: 'lark_md', content: `SKU\n<text_tag color='blue'>${input.sku || '未填写'}</text_tag>` } },
      { is_short: true, text: { tag: 'lark_md', content: `材质·款式\n<text_tag color='green'>${materialStyle || '未填写'}</text_tag>` } },
      { is_short: true, text: { tag: 'plain_text', content: `业务员\n${input.salesperson || '未填写'}` } },
      { is_short: true, text: { tag: 'plain_text', content: `下单时间\n${formatDate(input.orderedAt)}` } },
    ],
  })
  if (requirements) {
    elements.push({
      tag: 'div', element_id: 'requirements', text: { tag: 'plain_text', content: `生产要求\n${requirements}` },
    })
  }
  elements.push({
    tag: 'button', element_id: 'open_labor', text: { tag: 'plain_text', content: '查看工费' }, type: 'primary_filled', width: 'fill',
    behaviors: [{ type: 'open_url', default_url: input.actionUrl }],
  })
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: `工费待处理 · ${formatTitleDate(input.orderedAt)} · ${input.recordId}` },
      subtitle: { tag: 'plain_text', content: '跟单已提交工费确认，请及时处理' },
      template: 'green',
    },
    body: { direction: 'vertical', padding: '12px 12px 20px 12px', vertical_spacing: 'medium', elements },
  }
}


export const laborOutcomeNotificationTypes = [
  'labor.approve',
  'labor.return',
  'labor.return_to_follower',
  'labor.supplier_contract',
] as const


export type LaborOutcomeNotificationType = (typeof laborOutcomeNotificationTypes)[number]


export const outcomeCardCopy: Record<LaborOutcomeNotificationType, {
  title: string
  subtitle: string
  template: string
  actorLabel: string
  button: string
}> = {
  'labor.approve': {
    title: '工费已确认',
    subtitle: '老板已审核通过工费',
    template: 'green',
    actorLabel: '审核人',
    button: '查看工费',
  },
  'labor.return': {
    title: '工费已退回',
    subtitle: '老板已退回工费，请及时处理',
    template: 'red',
    actorLabel: '审核人',
    button: '查看工费',
  },
  'labor.return_to_follower': {
    title: '工费已退回跟单',
    subtitle: '报价员已退回跟单，请及时处理',
    template: 'red',
    actorLabel: '处理人',
    button: '查看工费',
  },
  'labor.supplier_contract': {
    title: '工费已进入合同下单',
    subtitle: '请及时下发供应商合同',
    template: 'blue',
    actorLabel: '审核人',
    button: '查看合同',
  },
}


export function buildLaborOutcomeCard(input: {
  kind: LaborOutcomeNotificationType
  imageKey?: string | null
  recordId: string
  sku: string
  material: string
  style: string
  actor: string
  actedAt: Date | string
  reason?: string | null
  actionUrl: string
}) {
  const copy = outcomeCardCopy[input.kind]
  const materialStyle = [input.material, input.style].map((part) => part.trim()).filter(Boolean).join(' · ')
  const reason = input.reason?.trim() ?? ''
  const elements: Array<Record<string, unknown>> = []
  if (input.imageKey) {
    elements.push({
      tag: 'img', element_id: 'product_image', img_key: input.imageKey,
      alt: { tag: 'plain_text', content: '产品图片' }, scale_type: 'fit_horizontal', preview: true,
    })
  }
  elements.push({
    tag: 'div', element_id: 'labor_info', text_size: 'heading', fields: [
      { is_short: true, text: { tag: 'lark_md', content: `SKU\n<text_tag color='blue'>${input.sku || '未填写'}</text_tag>` } },
      { is_short: true, text: { tag: 'lark_md', content: `材质·款式\n<text_tag color='green'>${materialStyle || '未填写'}</text_tag>` } },
      { is_short: true, text: { tag: 'plain_text', content: `${copy.actorLabel}\n${input.actor || '未填写'}` } },
      { is_short: true, text: { tag: 'plain_text', content: `处理时间\n${formatDate(input.actedAt)}` } },
    ],
  })
  if (reason) {
    elements.push({
      tag: 'div', element_id: 'reason', text: { tag: 'plain_text', content: `原因\n${abbreviate(reason, MAX_REQUIREMENTS_LENGTH)}` },
    })
  }
  elements.push({
    tag: 'button', element_id: input.kind === 'labor.supplier_contract' ? 'open_contract' : 'open_labor',
    text: { tag: 'plain_text', content: copy.button }, type: 'primary_filled', width: 'fill',
    behaviors: [{ type: 'open_url', default_url: input.actionUrl }],
  })
  return {
    schema: '2.0',
    config: { update_multi: true, width_mode: 'default' },
    header: {
      title: { tag: 'plain_text', content: `${copy.title} · ${formatTitleDate(input.actedAt)} · ${input.recordId}` },
      subtitle: { tag: 'plain_text', content: copy.subtitle },
      template: copy.template,
    },
    body: { direction: 'vertical', padding: '12px 12px 20px 12px', vertical_spacing: 'medium', elements },
  }
}
