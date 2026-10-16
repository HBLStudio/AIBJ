import assert from 'node:assert/strict'
import test from 'node:test'
import {
  operationFailureToast,
  operationFailureToastMessage,
  operationSubmittingToast,
  operationSuccessToast,
  upsertToast,
} from './operationToasts'

test('replaces a toast with the same id instead of stacking another', () => {
  const submitting = { id: 'op-1', tone: 'info' as const, title: '保存报价已提交，后台处理中' }
  const failed = { id: 'op-1', tone: 'failure' as const, title: '保存报价失败', detail: '部分内容保存失败，请检查后重试' }
  const next = upsertToast([submitting, { id: 'op-2', tone: 'success', title: '其他操作已完成' }], failed)
  assert.deepEqual(next.map((toast) => toast.id), ['op-2', 'op-1'])
  assert.equal(next.at(-1)?.title, failed.title)
  assert.equal(next.at(-1)?.detail, failed.detail)
  assert.equal(next.filter((toast) => toast.id === 'op-1').length, 1)
})

test('caps the toast list at four entries', () => {
  const current = [
    { id: 'a', tone: 'info' as const, title: 'a' },
    { id: 'b', tone: 'info' as const, title: 'b' },
    { id: 'c', tone: 'info' as const, title: 'c' },
    { id: 'd', tone: 'info' as const, title: 'd' },
  ]
  const next = upsertToast(current, { id: 'e', tone: 'success', title: 'e' })
  assert.deepEqual(next.map((toast) => toast.id), ['b', 'c', 'd', 'e'])
})

test('builds compact title and detail toasts', () => {
  assert.deepEqual(operationSubmittingToast('保存报价', '耳钉'), {
    title: '保存报价已提交，后台处理中',
    detail: '记录：耳钉',
  })
  assert.deepEqual(operationSuccessToast('报价保存成功', '耳钉'), {
    title: '报价保存成功',
    detail: '记录：耳钉；业务数据已保存。',
  })
  assert.deepEqual(
    operationFailureToast('保存报价', '部分内容保存失败，请检查后重试', null, '耳钉'),
    { title: '保存报价失败', detail: '记录：耳钉 部分内容保存失败，请检查后重试' },
  )
  assert.equal(
    operationFailureToastMessage('保存报价', '部分内容保存失败，请检查后重试'),
    '保存报价失败：部分内容保存失败，请检查后重试',
  )
  assert.equal(
    operationFailureToastMessage('保存工费', '工费确认保存失败，请稍后重试。', '0b149bf7-2546-48cb-ac34-db0da3c61585'),
    '保存工费失败：工费确认保存失败，请稍后重试。 请求 ID：0b149bf7-2546-48cb-ac34-db0da3c61585',
  )
  assert.equal(
    operationFailureToastMessage('保存产品描述', '明细保存失败，请稍后重试。 请求 ID：e2e-detail-request-1', 'e2e-detail-request-1'),
    '保存产品描述失败：明细保存失败，请稍后重试。 请求 ID：e2e-detail-request-1',
  )
  assert.equal(operationFailureToastMessage('保存报价', '   '), '保存报价失败：可在通知中查看失败详情后重试。')
})
