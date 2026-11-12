import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, URL } from 'node:url'
import process from 'node:process'

test('monthly archives preserve exact record blocks, current records, and undated guidance', async () => {
  const { planDecisionArchive, reconstructDecisionArchive } = await import('./archive-decision-records.mjs')
  const text = '# 会话与决策记录\r\n\r\n说明原文。\r\n\r\n'
    + '### 新结论（2026-11-12，已确认）\r\n\r\n最新结论。\r\n\r\n'
    + '## 2026-10-31 - 较早结论\r\n\r\n旧结论甲。\r\n\r\n### 依据\r\n\r\n[文档](开发文档.md)。\r\n\r\n'
    + '## 2026-11-01 - 本月另一结论\r\n\r\n仍留当前。\r\n\r\n'
    + '## 2026-09-02 - 更早结论\r\n\r\n旧结论乙，保留末尾。'
  const plan = planDecisionArchive(text, '2026-11')
  assert.deepEqual(Object.keys(plan.archives).sort(), ['2026-09', '2026-10'])
  assert.match(plan.current, /最新结论/)
  assert.match(plan.current, /仍留当前/)
  assert.match(plan.current, /说明原文/)
  assert.doesNotMatch(plan.current, /旧结论甲|旧结论乙/)
  assert.match(plan.archives['2026-10'], /\[文档\]\(开发文档\.md\)/)
  assert.equal(reconstructDecisionArchive(plan), text)
  assert.equal(plan.manifest.records.length, 5)
  assert.throws(() => reconstructDecisionArchive({
    ...plan, archives: { ...plan.archives, '2026-10': plan.archives['2026-10'].replace('旧结论甲', '篡改') },
  }), /archive_integrity/)
})

test('invalid month and headings inside fenced examples cannot silently move records', async () => {
  const { planDecisionArchive, reconstructDecisionArchive } = await import('./archive-decision-records.mjs')
  assert.throws(() => planDecisionArchive('内容', '2026-13'), /archive_month/)
  const text = '## 2026-11-12 - 当前\n\n```markdown\n## 2026-09-01 - 这只是示例\n```\n\n保留示例。\n'
  const plan = planDecisionArchive(text, '2026-11')
  assert.deepEqual(Object.keys(plan.archives), [])
  assert.equal(reconstructDecisionArchive(plan), text)
})

test('the CLI runs a dry plan through the actual project path and rejects unknown options', () => {
  const script = fileURLToPath(new URL('./archive-decision-records.mjs', import.meta.url))
  const result = spawnSync(process.execPath, [script, '--before', '2026-11'], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).integrity, true)
  const invalid = spawnSync(process.execPath, [script, '--unknown'], { encoding: 'utf8' })
  assert.notEqual(invalid.status, 0)
})
