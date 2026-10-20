import assert from 'node:assert/strict'
import test from 'node:test'
import { assertRecoveryCurrent, recoverableRequirements, type RequirementEvidence } from './requirements-recovery-plan.js'

const evidence: RequirementEvidence = {
  labor_id: 'labor', record_id: 'record', approved_at: '2026-10-15T07:00:00.000Z',
  baseline_at: '2026-10-15T06:00:00.000Z', baseline_save_id: 'save',
  baseline_value: '0.03微米', current_value: '0.5微米', category: 'approved_source_change',
  history_covered_through_approval: true, post_approval_manual_requirement_audits: [],
  source_changes_after_approval: [{ timestamp: Date.parse('2026-10-15T08:00:00Z') / 1000, before: '0.03微米', after: '0.5微米' }],
}
const current = {
  recordId: 'record', status: '审核通过', requirement: [{ text: '0.5微米', type: 'text' }],
  approvedAt: evidence.approved_at, baseline: '0.03微米', manualEdits: 0, deleted: false,
}
test('recovery excludes pre-approval changes and empty baselines requiring fallback evidence', () => {
  assert.deepEqual(recoverableRequirements([
    evidence, { ...evidence, labor_id: 'empty', baseline_value: null },
    { ...evidence, labor_id: 'before', category: 'source_change_before_approval' },
  ]), [evidence])
})
test('recovery requires a continuous source boundary matching saved baseline and current text', () => {
  assert.throws(() => recoverableRequirements([{ ...evidence, baseline_value: 'other' }]), /source_history_mismatch/)
  assert.throws(() => recoverableRequirements([{ ...evidence, history_covered_through_approval: false }]), /insufficient/)
  assert.throws(() => recoverableRequirements([evidence, evidence]), /duplicate/)
})
test('recovery refuses subsequent edits, reapproval, deletion, status or baseline changes', () => {
  assert.doesNotThrow(() => assertRecoveryCurrent(evidence, current))
  for (const changed of [
    { requirement: '人工改动' }, { manualEdits: 1 }, { approvedAt: '2026-10-16T07:00:00.000Z' },
    { deleted: true }, { status: '老板审核' }, { baseline: 'different' }, { recordId: 'other' },
  ]) assert.throws(() => assertRecoveryCurrent(evidence, { ...current, ...changed }), /recovery_conflict/)
})
