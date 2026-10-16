import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyLaborNoteAuthor,
  displayProductionOrderType,
  fieldDisplayTime,
  firstAssignedPerson,
  laborImagePayloadContainsToken,
  laborImages,
  laborNoteDisplayPerson,
  payloadFieldText,
  payloadFields,
  personFromField,
  recognitionResultText,
} from './new-quote-fields.js'

test('unwraps Feishu text arrays for SKU display', () => {
  assert.equal(payloadFieldText([{ text: 'GZR1127-14K-50-2.5U', type: 'text' }]), 'GZR1127-14K-50-2.5U')
  assert.equal(payloadFieldText('[{"text":"GZB456-S-8.5+2","type":"text"}]'), 'GZB456-S-8.5+2')
  assert.equal(payloadFieldText({ users: [{ name: '黄彬琳' }] }), '黄彬琳')
})

test('concatenates Feishu formula text segments instead of joining with commas', () => {
  assert.equal(
    payloadFieldText([
      { text: '耳饰\n', type: 'text' },
      { text: '材质：925纯银\n', type: 'text' },
      { text: '电镀：厚银+白金\n', type: 'text' },
      { text: '配件：5mm花束耳堵，耳堵需有S925字印', type: 'text' },
    ]),
    '耳饰\n材质：925纯银\n电镀：厚银+白金\n配件：5mm花束耳堵，耳堵需有S925字印',
  )
  assert.equal(payloadFieldText([{ name: '甲' }, { name: '乙' }]), '甲, 乙')
})

test('unwraps Feishu number and formula arrays for quantity display', () => {
  assert.equal(payloadFieldText([15]), '15')
  assert.equal(payloadFieldText('[15]'), '15')
  assert.equal(payloadFieldText([{ text: '30', type: 'text' }]), '30')
})

test('maps production-order 订单类型 option ids to 样品/大货', () => {
  assert.equal(displayProductionOrderType(['opt8j6VRYm']), '大货')
  assert.equal(displayProductionOrderType(['opt6hDLCw1']), '样品')
  assert.equal(displayProductionOrderType(['opt6hDLCw1', 'opt8j6VRYm']), '样品、大货')
  assert.equal(displayProductionOrderType('大货'), '大货')
  assert.equal(displayProductionOrderType([{ id: 'opt8j6VRYm', text: '大货' }]), '大货')
  assert.equal(displayProductionOrderType(['optUnknown', 'opt8j6VRYm']), '大货')
  assert.equal(displayProductionOrderType(['optUnknown']), '')
  assert.equal(displayProductionOrderType(null), '')
})

test('keeps plain text and empty values', () => {
  assert.equal(payloadFieldText('SKU-1'), 'SKU-1')
  assert.equal(payloadFieldText('  '), null)
  assert.equal(payloadFieldText(null), null)
  assert.equal(payloadFieldText(undefined), null)
  assert.equal(payloadFieldText('not-json['), 'not-json[')
})

test('keeps recognition JSON strings that payloadFieldText would unwrap to empty', () => {
  const raw = JSON.stringify({ 石头明细: ['ST-06967,62pcs'], 倒模重量: '9.2' })
  assert.equal(payloadFieldText(raw), null)
  assert.equal(recognitionResultText(raw), raw)
  assert.equal(recognitionResultText({ 倒模重量: '9.2' }), JSON.stringify({ 倒模重量: '9.2' }))
  assert.equal(recognitionResultText([{ text: raw }]), raw)
  assert.equal(recognitionResultText('  '), null)
})

test('reads fields from a payload object or a raw fields map', () => {
  assert.equal(payloadFields({ fields: { SKU: 'A' } }).SKU, 'A')
  assert.equal(payloadFields({ SKU: 'B' }).SKU, 'B')
  assert.deepEqual(payloadFields(null), {})
})

test('builds labor image urls from attachment metadata', () => {
  assert.deepEqual(
    laborImages('rec/1', [{ file_token: 'tok-1', name: 'a.png' }], '产品图'),
    [{ url: '/api/labor-fee-confirmations/rec%2F1/images/tok-1', name: 'a.png', fileToken: 'tok-1' }],
  )
  assert.deepEqual(laborImages('rec1', [{ file_token: '' }], '产品图'), [])
  assert.equal(laborImages('rec1', [{ file_token: 'x'.repeat(501) }], '产品图').length, 0)
})

test('accepts JSON-string attachment arrays from formula fields', () => {
  const images = laborImages('rec1', JSON.stringify([{ file_token: 'logo-1', name: 'logo.png' }]), 'LOGO图')
  assert.equal(images[0]?.fileToken, 'logo-1')
  assert.equal(images[0]?.name, 'logo.png')
})

test('accepts new quote attachmentToken metadata', () => {
  const images = laborImages('rec1', [{ attachmentToken: 'attach-1', name: 'image.png' }], '产品图')
  assert.deepEqual(images[0], { url: '/api/labor-fee-confirmations/rec1/images/attach-1', name: 'image.png', fileToken: 'attach-1' })
})

test('builds labor image urls from local packaging asset ids', () => {
  const images = laborImages('rec1', [{ asset_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'pack.png' }], '包装图')
  assert.deepEqual(images[0], {
    url: '/api/labor-fee-confirmations/rec1/images/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    name: 'pack.png',
    fileToken: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  })
})

test('bounds labor image token lookup across product, logo and cad fields', () => {
  const fields = {
    产品图: Array.from({ length: 401 }, (_, index) => ({ file_token: `img-${index}` })),
    包装图: [{ asset_id: 'pkg-ok' }],
    LOGO图: [{ file_token: 'logo-ok' }],
    CAD图: [{ file_token: 'x'.repeat(501) }],
  }
  assert.equal(laborImagePayloadContainsToken(fields, 'img-399'), true)
  assert.equal(laborImagePayloadContainsToken(fields, 'img-400'), false)
  assert.equal(laborImagePayloadContainsToken(fields, 'pkg-ok'), true)
  assert.equal(laborImagePayloadContainsToken(fields, 'logo-ok'), true)
  assert.equal(laborImagePayloadContainsToken(fields, 'x'.repeat(501)), false)
  assert.equal(laborImagePayloadContainsToken(fields, ''), false)
})

test('reads person snapshots from Feishu user arrays', () => {
  assert.deepEqual(
    personFromField([{ union_id: 'on_u1', name: '报价员甲', id_type: 'union_id' }]),
    { unionId: 'on_u1', name: '报价员甲', avatarUrl: null },
  )
  assert.deepEqual(
    personFromField([{ id: 'ou_open', id_type: 'open_id', name: '忽略', avatar_url: 'https://s1-imfile.feishucdn.com/a.png' }]),
    { unionId: '', name: '忽略', avatarUrl: 'https://s1-imfile.feishucdn.com/a.png' },
  )
  assert.deepEqual(personFromField([{ name: '仅姓名' }]), { unionId: '', name: '仅姓名', avatarUrl: null })
  assert.deepEqual(
    personFromField({ users: [{ id: 'on_sales', name: '黄彬琳', avatarUrl: null }] }),
    { unionId: 'on_sales', name: '黄彬琳', avatarUrl: null },
  )
  assert.deepEqual(
    personFromField('{"users":[{"id":"on_sales","name":"黄彬琳"}]}'),
    { unionId: 'on_sales', name: '黄彬琳', avatarUrl: null },
  )
})

test('resolves labor note authors from assigned people instead of role titles', () => {
  const related = { 业务员: [{ union_id: 'on_sales', name: '黄彬琳', id_type: 'union_id' }] }
  const fields = { 跟单员: [{ union_id: 'on_follow', name: '跟单甲', id_type: 'union_id' }] }
  assert.deepEqual(laborNoteDisplayPerson('business_note', null, fields, related), { unionId: 'on_sales', name: '黄彬琳', avatarUrl: null })
  assert.deepEqual(laborNoteDisplayPerson('follower_note', 'follower_note', fields, related), { unionId: 'on_follow', name: '跟单甲', avatarUrl: null })
  assert.equal(laborNoteDisplayPerson('business_note', null, { 业务员: '业务员' }, {}), null)
  assert.deepEqual(
    applyLaborNoteAuthor({ commentType: 'business_note', sourceKey: 'business_note', authorUnionId: '', authorName: '业务员' }, fields, related),
    { commentType: 'business_note', sourceKey: 'business_note', authorUnionId: 'on_sales', authorName: '黄彬琳', authorAvatarUrl: null },
  )
  assert.deepEqual(
    applyLaborNoteAuthor({ commentType: 'follower_note', authorUnionId: null, authorName: '跟单员' }, {}, {}),
    { commentType: 'follower_note', authorUnionId: null, authorName: '跟单员', authorAvatarUrl: null },
  )
})

test('prefers a nested union id over a related open id person snapshot', () => {
  const related = { 业务员: [{ id: 'ou_open', name: '黄彬琳', avatar_url: 'https://s1-imfile.feishucdn.com/a.png' }] }
  const fields = { 业务员: { users: [{ id: 'on_sales', name: '黄彬琳', avatarUrl: null }] }, 跟单员: { users: [{ id: 'on_sales', name: '黄彬琳' }] } }
  assert.deepEqual(firstAssignedPerson(related.业务员, fields.业务员), { unionId: 'on_sales', name: '黄彬琳', avatarUrl: null })
  assert.deepEqual(laborNoteDisplayPerson('business_note', null, fields, related), { unionId: 'on_sales', name: '黄彬琳', avatarUrl: null })
  assert.deepEqual(laborNoteDisplayPerson('follower_note', null, fields, related), { unionId: 'on_sales', name: '黄彬琳', avatarUrl: null })
})

test('prefers ISO timestamps for warehouse dates', () => {
  assert.equal(fieldDisplayTime(1_746_816_000_000), new Date(1_746_816_000_000).toISOString())
  assert.equal(fieldDisplayTime([{ text: '2026-09-08', type: 'text' }]), '2026-09-08')
})
