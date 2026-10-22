import assert from 'node:assert/strict'

export const RECOVERY = {
  batch: 'production-reczz28Mtw3Yhnz9-undo-20261015',
  poId: '187fcc5e-d4e5-4ec1-bf00-f5285490f426',
  pqId: 'ddeacb6f-4aa6-4cd7-ad8f-4fc157aceb6d',
  poRecord: 'reczz28Mtw3Yhnz9',
  pqRecord: 'reczz28NIr0jOVup',
  base: 'OaYMbLK5LapIA2s0JJecPd5On3b',
  poTable: 'tblu7PmuNezJPl3W',
  pqTable: 'tblhRLjazkOvhKpW',
  start: Date.parse('2026-10-15T00:00:00+08:00') / 1000,
  end: Date.parse('2026-10-16T00:00:00+08:00') / 1000,
}

export function normalizeField(value, field, users) {
  if (value === '' || value == null || (Array.isArray(value) && !value.length)) return null
  if (field.type === 11) {
    if (typeof value === 'string') {
      const matches = users.filter(user => user.name === value)
      assert.equal(matches.length, 1, `ambiguous_person:${value}`)
      value = [{ id: matches[0].feishu_union_id }]
    }
    const people = Array.isArray(value) ? value : value.users
    assert.ok(Array.isArray(people), `invalid_people:${field.field_name}`)
    return people.map(person => {
      assert.match(person.id, /^on_/, 'person_must_use_union_id')
      return { id: person.id }
    }).sort((a, b) => a.id.localeCompare(b.id))
  }
  if (field.type === 17) return value.map(item => ({ file_token: item.file_token ?? item.attachmentToken ?? item.id }))
  if (field.type === 3 && typeof value === 'string' && value.startsWith('opt')) {
    const option = field.property?.options?.find(item => item.id === value)
    assert.ok(option, `missing_option:${value}`)
    return option.name
  }
  return value
}

// Undo only this user's system writes and the following assistant side effects.
// An earlier same-day edit by a colleague is deliberately outside the selection.
export function undoFields(history, fieldList, users, includeAssistant = false) {
  assert.equal(history.ok, true)
  assert.equal(history.data.has_more, false, 'incomplete_history')
  const day = history.data.items.filter(item => item.create_time >= RECOVERY.start && item.create_time < RECOVERY.end)
  const direct = day.filter(item => item.operator === 'AIBJ2.0')
  assert.ok(direct.length, 'no_system_actions')
  const first = Math.min(...direct.map(item => item.create_time))
  const selected = day.filter(item => item.create_time >= first)
  for (const item of selected) {
    assert.ok(item.operator === 'AIBJ2.0' || (includeAssistant && item.operator === '多维表格助手'), 'later_other_actor')
  }
  const patch = {}, current = {}, revisions = []
  for (const item of selected.sort((a, b) => b.rev - a.rev)) {
    revisions.push(item.rev)
    for (const change of item.field_changes ?? []) {
      const field = fieldList.find(field => field.field_id === change.field_id)
      assert.ok(field && ![20, 21, 1001, 1002, 1003, 1004, 1005].includes(field.type), `non_writable_field:${change.field_id}`)
      const key = field.field_name
      if (!(key in current)) current[key] = normalizeField(change.after, field, users)
      patch[key] = normalizeField(change.before, field, users)
    }
  }
  return { patch, current, revisions }
}

export function assertCurrent(actual, expected, fieldList, users) {
  for (const [key, value] of Object.entries(expected)) {
    const field = fieldList.find(field => field.field_name === key)
    assert.deepEqual(normalizeField(actual[key], field, users), value, `field_conflict:${key}`)
  }
}

export function personValue(user) {
  assert.match(user.feishu_union_id, /^on_/)
  return { users: [{ id: user.feishu_union_id, name: user.name }] }
}

export function restoredLocalPayloads(before, remote, plan) {
  const poPatch = plan.po.patch
  const quoter = before.users.find(user => user.feishu_union_id === poPatch.报价员[0].id)
  const roster = before.refs.filter(row => row.payload.fields.供应商名称 === poPatch.供应商)
  assert.equal(roster.length, 1, 'supplier_roster_not_unique')
  const purchaser = before.users.find(user => user.feishu_union_id === roster[0].payload.fields.采购员)
  assert.ok(quoter && purchaser, 'missing_restored_owners')
  const poPayload = JSON.parse(JSON.stringify(before.po[0].payload))
  Object.assign(poPayload, {
    followerSku: poPatch['SKU(跟单提供)'],
    followerRequirements: poPatch['生产要求（跟单填写）'],
    productionRequirements: poPatch['生产要求(业务填写)'],
    cadImages: poPatch.CAD图,
    supplier: poPatch.供应商, quoterUnionId: quoter.feishu_union_id,
    purchaserUnionId: purchaser.feishu_union_id, purchaserName: purchaser.name,
  })
  delete poPayload.cadSubmittedAt
  delete poPayload.skipLaborConfirmation
  poPayload.fields = { ...poPayload.fields, ...poPatch,
    已提交报价员: personValue(quoter),
    '生产要求(业务仅可阅读)': [{ text: poPatch['生产要求(业务填写)'], type: 'text' }],
  }
  const fields = { ...before.pq[0].payload.fields, ...plan.pq.patch,
    报价员: personValue(quoter), 采购员: personValue(purchaser),
    供应商: [{ text: poPatch.供应商, type: 'text' }],
    SKU: [{ text: poPatch['SKU(跟单提供)'], type: 'text' }],
    生产要求: [{ text: poPatch['生产要求（跟单填写）'], type: 'text' }],
    CAD图: poPatch.CAD图,
  }
  assert.equal(remote.pq.fields['修改供应商'] ?? null, null, 'supplier_override_conflict')
  return { poPayload, pqPayload: { ...before.pq[0].payload, fields }, fields, quoter, purchaser }
}
