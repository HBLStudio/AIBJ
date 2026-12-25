import assert from 'node:assert/strict'
import test from 'node:test'
import { productionActionOutcome } from './productionActionOutcome'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { status: '待确认CAD', orderType: '样品' } as ProductionDetail

test('decision outcomes use the shared flow and identify who handles the next stage', () => {
  assert.match(productionActionOutcome(detail, 'confirm_cad', '重画'), /跟单.*提交CAD.*跟单员/)
  assert.match(productionActionOutcome(detail, 'confirm_cad', '可生产'), /确认供应商.*跟单员/)
  assert.match(productionActionOutcome(detail, 'submit_cad'), /确认CAD.*业务员/)
  assert.match(productionActionOutcome(detail, 'confirm_sample', '重新做'), /重做.*跟单员.*影像清空.*视频可选/)
  assert.match(productionActionOutcome(detail, 'confirm_sample', '确认做大货'), /样品单完成.*另建大货单.*跟单员/)
  assert.match(productionActionOutcome(detail, 'confirm_sample', '退回重交影像'), /跟单提交产品影像.*跟单员.*影像清空.*历史记录/)
  assert.match(productionActionOutcome(detail, 'confirm_remake', '确认退货'), /已退货.*终止.*工费和合同记录保留/)
  assert.doesNotMatch(productionActionOutcome(detail, 'confirm_remake', '确认退货'), /作废/)
  assert.match(productionActionOutcome(detail, 'submit_mold_photos'), /确认.*业务员/)
})

test('mold submission hands off to business confirmation and confirmation hands off to follower product media', () => {
  const mold = { ...detail, orderType: '大货', status: '待提交模具影像' }
  assert.equal(productionActionOutcome(mold, 'submit_mold_photos'), '本单进入「业务确认版种影像」，由本单业务员接手。')
  assert.equal(productionActionOutcome({ ...mold, status: '待确认模具影像' }, 'confirm_mold'), '本单进入「跟单提交产品影像」，由本单跟单员接手。')
})

test('skipping product images is reflected in mold, follower submission and sample remake outcomes', () => {
  const withoutImages = { ...detail, needsProductImages: false }
  assert.equal(productionActionOutcome({ ...withoutImages, orderType: '大货' }, 'confirm_mold'), '本单进入「跟单直接入库」，由本单跟单员接手，无需上传产品影像。')
  assert.equal(productionActionOutcome({ ...withoutImages, orderType: '大货' }, 'submit_sample_photos'), '无需提交产品影像，将直接入库。确认提交后直接入库发货，流程结束，无需再经业务确认。')
  assert.equal(productionActionOutcome(withoutImages, 'submit_sample_photos'), '无需提交产品影像，将直接入库。确认提交后直接入库发货，流程结束，无需再经业务确认。')
  assert.equal(productionActionOutcome(withoutImages, 'confirm_remake', '可以重新提供样品'), '本单进入「跟单直接入库」，由本单跟单员接手，无需上传产品影像。')
  assert.match(productionActionOutcome(withoutImages, 'confirm_sample', '重新做'), /无需提交产品影像.*直接确认入库发货/)
})

test('no unselected result is described as an already confirmed transition', () => {
  assert.match(productionActionOutcome(detail, 'confirm_cad'), /选择处理结果后/)
  assert.match(productionActionOutcome(detail, 'confirm_supplier'), /工费.*报价员.*合同.*采购员/)
  assert.match(productionActionOutcome({ ...detail, status: '待指派跟单员' }, 'void'), /原单将在「已作废」视图保留/)
  assert.match(productionActionOutcome(detail, 'void'), /尚未确认供应商.*已作废/)
  assert.match(productionActionOutcome({ ...detail, status: '工费确认中' }, 'void'), /待确认作废.*供应商确认截图/)
  assert.match(productionActionOutcome({ ...detail, status: '工费确认中' }, 'request_pause'), /待确认暂停.*锁定.*供应商确认截图/)
  assert.match(productionActionOutcome({ ...detail, status: '已暂停' }, 'request_resume'), /待确认启用.*供应商确认截图/)
  assert.match(productionActionOutcome(detail, 'return_to_step'), /业务重新指派.*CAD.*清空.*工费和合同记录保留/)
})
