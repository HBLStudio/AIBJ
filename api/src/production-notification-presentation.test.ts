import assert from 'node:assert/strict'
import test from 'node:test'
import { productionNotificationPresentation } from './production-notification-presentation.js'

test('workflow cards separate summary, action and full multiline reason without changing comments', () => {
  const body = 'CAD已退回。\n下一步：请重画。\n原因：尺寸不对\n第二行 0'
  assert.deepEqual(productionNotificationPresentation('production.confirm_cad', body), {
    body: 'CAD已退回。', sections: [{ label: '需要你处理', value: '请重画。' }, { label: '原因', value: '尺寸不对\n第二行 0' }],
  })
  assert.deepEqual(productionNotificationPresentation('production.submit_cad', '已提交。\n下一步：请确认。'), {
    body: '已提交。', sections: [{ label: '需要你处理', value: '请确认。' }],
  })
  for (const type of ['production.comment', 'quote.comment', 'labor.return']) assert.deepEqual(productionNotificationPresentation(type, body), { body })
  assert.deepEqual(productionNotificationPresentation('production.unknown', '旧正文'), { body: '旧正文' })
})
