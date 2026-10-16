import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { isContactUserEmployed, listEmployedContactUsers, lookupContactUser, parseContactUser } from './feishu-contact.js'

const contactConfig = loadConfig({
  FEISHU_APP_ID: 'app-id',
  FEISHU_APP_SECRET: 'app-secret',
})

function mockFeishu(handler: (url: string) => Response) {
  const originalFetch = globalThis.fetch
  const requests: string[] = []
  globalThis.fetch = (async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('/auth/v3/tenant_access_token/internal')) {
      return new Response(JSON.stringify({ tenant_access_token: 'tenant-token' }), { status: 200 })
    }
    return handler(url)
  }) as typeof fetch
  return {
    requests,
    restore() {
      globalThis.fetch = originalFetch
    },
  }
}

test('parseContactUser requires union_id and treats resigned people as not employed', () => {
  assert.equal(parseContactUser({ name: '甲' }), null)
  const employed = parseContactUser({
    union_id: 'on_sales',
    name: '业务员甲',
    avatar: { avatar_72: 'https://example.com/a.png' },
    status: { is_activated: true, is_resigned: false, is_exited: false, is_unjoin: false },
  })
  assert.deepEqual(employed, {
    unionId: 'on_sales',
    name: '业务员甲',
    avatarUrl: 'https://example.com/a.png',
    status: { is_activated: true, is_resigned: false, is_exited: false, is_unjoin: false, is_frozen: false },
  })
  assert.equal(isContactUserEmployed(employed!), true)
  assert.equal(isContactUserEmployed({
    status: { is_activated: true, is_resigned: true },
  }), false)
  assert.equal(isContactUserEmployed({
    status: { is_activated: false, is_exited: true },
  }), false)
})

test('listEmployedContactUsers walks scopes, departments and skips resigned people', async () => {
  const feishu = mockFeishu((url) => {
    if (url.includes('/contact/v3/scopes')) {
      return new Response(JSON.stringify({
        code: 0,
        data: { department_ids: ['od-root'], user_ids: ['on_extra'], has_more: false },
      }), { status: 200 })
    }
    if (url.includes('/contact/v3/departments/od-root/children')) {
      return new Response(JSON.stringify({ code: 0, data: { items: [{ open_department_id: 'od-child' }], has_more: false } }), { status: 200 })
    }
    if (url.includes('/contact/v3/departments/od-child/children')) {
      return new Response(JSON.stringify({ code: 0, data: { items: [], has_more: false } }), { status: 200 })
    }
    if (url.includes('/contact/v3/users/find_by_department') && url.includes('department_id=od-root')) {
      return new Response(JSON.stringify({
        code: 0,
        data: {
          items: [{
            union_id: 'on_sales',
            name: '业务员甲',
            status: { is_activated: true, is_resigned: false, is_exited: false, is_unjoin: false },
          }, {
            union_id: 'on_left',
            name: '已离职乙',
            status: { is_activated: false, is_resigned: true },
          }],
          has_more: false,
        },
      }), { status: 200 })
    }
    if (url.includes('/contact/v3/users/find_by_department') && url.includes('department_id=od-child')) {
      return new Response(JSON.stringify({ code: 0, data: { items: [], has_more: false } }), { status: 200 })
    }
    if (url.includes('/contact/v3/users/on_extra')) {
      return new Response(JSON.stringify({
        code: 0,
        data: {
          user: {
            union_id: 'on_extra',
            name: '通讯录丙',
            status: { is_activated: true, is_resigned: false, is_exited: false, is_unjoin: false },
          },
        },
      }), { status: 200 })
    }
    throw new Error(`Unexpected fetch: ${url}`)
  })
  try {
    const employed = await listEmployedContactUsers(contactConfig)
    assert.equal(employed.size, 2)
    assert.equal(employed.get('on_sales')?.name, '业务员甲')
    assert.equal(employed.get('on_extra')?.name, '通讯录丙')
    assert.equal(employed.has('on_left'), false)
    assert.equal(feishu.requests.some((url) => url.includes('user_id_type=union_id')), true)
  } finally {
    feishu.restore()
  }
})

test('lookupContactUser classifies missing and forbidden users', async () => {
  const missing = mockFeishu(() => new Response(JSON.stringify({ code: 41004, msg: 'user not exist' }), { status: 400 }))
  try {
    assert.deepEqual(await lookupContactUser(contactConfig, 'on_missing'), { status: 'not_found' })
  } finally {
    missing.restore()
  }

  const forbidden = mockFeishu(() => new Response(JSON.stringify({ code: 41050, msg: 'no permission' }), { status: 400 }))
  try {
    assert.deepEqual(await lookupContactUser(contactConfig, 'on_hidden'), { status: 'forbidden' })
  } finally {
    forbidden.restore()
  }
})
