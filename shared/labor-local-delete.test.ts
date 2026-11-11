import assert from 'node:assert/strict'
import test from 'node:test'
import { canDeleteDesignDevLabor } from './labor-local-delete.js'

test('local deletion requires direct design-development source, processing status and assigned quoter or super admin', () => {
  const entry = { isDirectDesignDevEntry: true, laborStatus: '报价处理', quoterUnionId: 'on-self' }
  assert.equal(canDeleteDesignDevLabor(['design_dev'], 'on-self', entry), true)
  assert.equal(canDeleteDesignDevLabor(['quoter'], 'on-self', entry), true)
  assert.equal(canDeleteDesignDevLabor(['super_admin'], 'on-other', entry), true)
  for (const role of ['boss', 'labor_fee_reader', 'sales', 'purchaser']) assert.equal(canDeleteDesignDevLabor([role], 'on-self', entry), false)
  assert.equal(canDeleteDesignDevLabor(['design_dev'], 'on-other', entry), false)
  assert.equal(canDeleteDesignDevLabor(['design_dev'], null, entry), false)
  for (const role of ['design_dev', 'super_admin']) {
    assert.equal(canDeleteDesignDevLabor([role], 'on-self', { ...entry, isDirectDesignDevEntry: false }), false)
    assert.equal(canDeleteDesignDevLabor([role], 'on-self', { ...entry, laborStatus: '退回报价' }), false)
  }
})
