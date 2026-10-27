import assert from 'node:assert/strict'
import test from 'node:test'
import { workspaceRefreshMessage } from './workspaceRefreshMessage'

test('refresh error explains when stale rows remain visible', () => {
  assert.equal(
    workspaceRefreshMessage('加载失败', true),
    '加载失败 已保留上次成功加载的数据，请重试以获取最新结果。',
  )
  assert.equal(workspaceRefreshMessage('加载失败', false), '加载失败')
})
