import assert from 'node:assert/strict'
import test from 'node:test'
import { productionActionOutcome } from './productionActionOutcome'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { status: '待确认CAD', orderType: '样品' } as ProductionDetail

test('decision outcomes use the shared flow and identify who handles the next stage', () => {
  assert.match(productionActionOutcome(detail, 'confirm_cad', '重画'), /跟单.*提交CAD.*跟单员/)
  assert.match(productionActionOutcome(detail, 'confirm_cad', '可生产'), /确认供应商.*跟单员/)
  assert.match(productionActionOutcome(detail, 'submit_cad'), /确认CAD.*业务员/)
  assert.match(productionActionOutcome(detail, 'confirm_sample', '重新做'), /重做.*跟单员.*影像清空/)
  assert.match(productionActionOutcome(detail, 'confirm_sample', '确认做大货'), /样品单完成.*另建大货单.*跟单员/)
  assert.match(productionActionOutcome(detail, 'confirm_remake', '确认退货'), /作废.*工费和合同记录保留/)
  assert.match(productionActionOutcome(detail, 'submit_mold_photos'), /确认.*业务员/)
})

test('no unselected result is described as an already confirmed transition', () => {
  assert.match(productionActionOutcome(detail, 'confirm_cad'), /选择处理结果后/)
  assert.match(productionActionOutcome(detail, 'confirm_supplier'), /工费.*报价员.*合同.*采购员/)
  assert.match(productionActionOutcome({ ...detail, status: '待指派跟单员' }, 'void'), /直接作废并删除/)
  assert.match(productionActionOutcome(detail, 'void'), /待确认作废.*跟单员/)
  assert.match(productionActionOutcome(detail, 'return_to_step'), /业务重新指派.*CAD.*清空.*工费和合同记录保留/)
})
