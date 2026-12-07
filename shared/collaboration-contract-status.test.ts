import assert from 'node:assert/strict'
import test from 'node:test'
import { COLLABORATION_ACTIVE_CONTRACT_STATUSES, isCollaborationActiveContractStatus } from './collaboration-contract-status.js'

test('collaboration reads stay available for issued, changed and re-issued contracts', () => {
  assert.deepEqual(
    [...COLLABORATION_ACTIVE_CONTRACT_STATUSES],
    ['已下发', '已变更', '已变更已下发', '合同已变更'],
  )
  for (const status of ['已下发', ' 已变更 ', '已变更已下发', '合同已变更']) {
    assert.equal(isCollaborationActiveContractStatus(status), true, status)
  }
  for (const status of ['未下发', '已撤回', '已作废', '', null, undefined]) {
    assert.equal(isCollaborationActiveContractStatus(status), false, String(status))
  }
})
