import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { parseCreationContext, projectCreationFingerprint, resolveProjectOwnerGrant } from './public-project-owner.js'
import { assertQuoteSyncSnapshotRange } from './quote-test-record-scope.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

const context = { contractVersion: 'project-owner-v1', ownerUnionId: 'on_owner', recordScope: 'regular', sourceProjectId: 'project-1' }
test('new creation context is mandatory and strict, never silently accepting a scope or version fallback', () => {
  assert.deepEqual(parseCreationContext(JSON.stringify(context)), context)
  for (const input of [undefined, '{}', 'null', '{', JSON.stringify({ ...context, extra: 1 }), JSON.stringify({ ...context, contractVersion: 'v0' }),
    JSON.stringify({ ...context, ownerUnionId: '' }), JSON.stringify({ ...context, ownerUnionId: 'ou_open' })]) {
    assert.throws(() => parseCreationContext(input), /invalid_creation_context/)
  }
  for (const recordScope of ['test', '', null]) assert.throws(() => parseCreationContext(JSON.stringify({ ...context, recordScope })), /record_scope_not_allowed/)
})

test('only explicit application grants authorize owners, with a separately declared labor quoter', () => {
  const config = loadConfig({ NODE_ENV: 'test', PUBLIC_PROJECT_OWNER_GRANTS: JSON.stringify([
    { app: 'jewelry-ai', owners: [{ ownerUnionId: 'on_owner', laborQuoterUnionId: 'on_quoter' }] },
  ]) })
  assert.deepEqual(resolveProjectOwnerGrant(config, 'jewelry-ai', 'on_owner'), { ownerUnionId: 'on_owner', laborQuoterUnionId: 'on_quoter' })
  assert.throws(() => resolveProjectOwnerGrant(config, 'other', 'on_owner'), /owner_identity_not_allowed/)
  assert.throws(() => resolveProjectOwnerGrant(config, 'jewelry-ai', 'on_other'), /owner_identity_not_allowed/)
  assert.throws(() => resolveProjectOwnerGrant(loadConfig({ NODE_ENV: 'test' }), 'jewelry-ai', 'on_owner'), /owner_identity_not_allowed/)
  const broken = { ...config, PUBLIC_PROJECT_OWNER_GRANTS: '[{"app":"jewelry-ai","owners":[{"ownerUnionId":"on_owner","unknown":1}]}]' }
  assert.throws(() => resolveProjectOwnerGrant(broken, 'jewelry-ai', 'on_owner'), /public_api_configuration_invalid/)
})

test('creation fingerprint binds app, version, owner, scope, project and business fingerprint', () => {
  const original = projectCreationFingerprint('jewelry-ai', context as never, 'business-a')
  for (const changed of [{ ownerUnionId: 'on_other' }, { sourceProjectId: 'project-2' }, { recordScope: 'test' }, { contractVersion: 'v2' }]) {
    assert.notEqual(projectCreationFingerprint('jewelry-ai', { ...context, ...changed } as never, 'business-a'), original)
  }
  assert.notEqual(projectCreationFingerprint('other', context as never, 'business-a'), original)
  assert.notEqual(projectCreationFingerprint('jewelry-ai', context as never, 'business-b'), original)
})

test('snapshot proofs only exempt role inference after live verification, with nested persisted marks always winning', () => {
  const proof = { app: 'jewelry-ai', contractVersion: 'project-owner-v1', creationId: 'created-source' }
  assert.throws(() => assertQuoteSyncSnapshotRange({ purchaserUnionId: TEST_RECORD_OWNER_UNION_ID, trustedRegularCreation: proof }, 'regular'), /scope_mismatch/)
  assert.throws(() => assertQuoteSyncSnapshotRange({ payload: { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID }, trustedRegularCreation: proof },
    'regular', { payload: { trustedRegularCreation: proof } }), /scope_mismatch/)
  assert.doesNotThrow(() => assertQuoteSyncSnapshotRange({ purchaserUnionId: TEST_RECORD_OWNER_UNION_ID, trustedRegularCreation: proof },
    'regular', { payload: { trustedRegularCreation: proof } }))
})
