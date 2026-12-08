const FEISHU_MESSAGE_UUID_MAX = 50

/** Prefixes stay ≤14 characters so a 36-character notification id fits Feishu's 50-character uuid. `quote.comment` keeps its existing prefix because those messages already send. */
const TEXT_NOTIFICATION_UUID_PREFIX: Record<string, string> = {
  'quote.comment': 'aibj-comment-',
  'quote.comment_withdrawn': 'aibj-qcw-',
  'quote.recognition_success': 'aibj-recog-',
  'quote.approve': 'aibj-qap-',
  'quote.return': 'aibj-qrt-',
  'quote.transfer': 'aibj-qtf-',
  'quote.approved_updated': 'aibj-qau-',
  'labor.comment': 'aibj-lcm-',
  'labor.comment_withdrawn': 'aibj-lcw-',
  'labor.contract_changed': 'aibj-lcc-',
  'production.comment_withdrawn': 'aibj-pcw-',
  'alert.aggregate.summary': 'aibj-agg-',
  'quote.recognition_timeout': 'aibj-rto-',
  'quote.pre_recognition': 'aibj-pre-',
  'supplier.roster.purchaser_departed': 'aibj-srd-',
  'supplier.roster.duplicates': 'aibj-sdu-',
  'contract.status_changed': 'aibj-csc-',
  'contract.voided': 'aibj-cvd-',
  'contract.return_modification': 'aibj-crm-',
  'labor.return_modification': 'aibj-lrm-',
  'labor.update_labor': 'aibj-lul-',
}

export function feishuTextNotificationUuid(notificationType: string, notificationId: string): string {
  const prefix = TEXT_NOTIFICATION_UUID_PREFIX[notificationType]
    ?? (notificationType.startsWith('production.') ? 'aibj-po-' : undefined)
  if (!prefix) throw new Error(`feishu_notification_uuid_prefix_missing:${notificationType}`)
  const id = notificationId.trim()
  const uuid = `${prefix}${id}`
  if (!id || uuid.length > FEISHU_MESSAGE_UUID_MAX) throw new Error('feishu_message_uuid_invalid')
  return uuid
}

export function feishuCreateMessageBody(input: {
  receiveId: string
  msgType: 'interactive' | 'text' | 'file'
  content: string
  uuid: string
}) {
  const uuid = input.uuid.trim()
  if (!uuid || uuid.length > 50) throw new Error('feishu_message_uuid_invalid')
  return {
    receive_id: input.receiveId,
    msg_type: input.msgType,
    content: input.content,
    uuid,
  }
}
