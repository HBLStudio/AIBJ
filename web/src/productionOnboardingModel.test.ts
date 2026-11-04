import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PRODUCTION_ONBOARDING_VERSION,
  productionOnboardingModules,
  productionOnboardingStorageKey,
  productionShortcutTips,
} from './productionOnboardingModel'

test('production onboarding groups the requested workflows into short tours', () => {
  assert.deepEqual(productionOnboardingModules.map((module) => module.id), ['quickstart', 'browse', 'table', 'collaboration'])
  assert.ok(productionOnboardingModules.every((module) => module.steps.length > 0 && module.steps.length <= 8))
  const text = productionOnboardingModules.flatMap((module) => module.steps).map((step) => `${step.title} ${step.description}`).join('\n')
  for (const label of ['搜索', '筛选', '排序', '冻结', '多选', '编辑', '复制', '粘贴', '评论', '导出', '提交', '退回', '撤回', '作废', '历史']) {
    assert.match(text, new RegExp(label))
  }
})

test('production onboarding storage is isolated by union id and version', () => {
  assert.equal(productionOnboardingStorageKey('union/one'), `aibj:production-onboarding:${PRODUCTION_ONBOARDING_VERSION}:union%2Fone`)
  assert.notEqual(productionOnboardingStorageKey('union-one'), productionOnboardingStorageKey('union-two'))
  assert.match(productionOnboardingStorageKey(null), /anonymous$/)
})

test('shortcut reference remains compact and covers editing safeguards', () => {
  assert.equal(productionShortcutTips.length, 6)
  const text = productionShortcutTips.flat().join(' ')
  for (const label of ['Ctrl/Cmd+C', 'Ctrl/Cmd+V', 'Ctrl/Cmd+Z', '保存']) assert.match(text, new RegExp(label.replace(/[+/]/g, '\\$&')))
})
