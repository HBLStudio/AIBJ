import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'

test('manual production validation and upload errors identify the field or upload issue and keep request ids', () => {
  for (const [code, message] of [
    ['production_order_urgency_required', '请选择紧急程度（紧急或正常交期）。'],
    ['production_order_quantity_required', '请填写下单数量。'],
    ['production_order_sale_price_invalid', '售价必须是不小于 0 的有效数字。'],
    ['production_order_sku_too_long', '业务 SKU不能超过 200 个字符。'],
    ['production_order_upload_invalid', '生产单附件上传未完成或文件无法读取，请重新选择附件后提交。'],
  ]) {
    assert.equal(readableProductionOrderError(new ApiError(code, 400, code, 'manual-1'), '创建失败'), `${message} 请求 ID：manual-1`)
  }
})

test('manual create errors retain login, attachment and transport guidance and hide unknown error codes', () => {
  assert.equal(readableProductionOrderError(new ApiError('unauthenticated', 401, 'unauthenticated', 'login-1'), '创建失败'), '登录已失效，请重新登录。 请求 ID：login-1')
  assert.equal(readableProductionOrderError(new ApiError('production_order_product_image_required', 400, 'production_order_product_image_required', null), '创建失败'), '请在「产品图」上传图片。')
  assert.equal(readableProductionOrderError(new TypeError('Failed to fetch'), '创建失败'), '网络连接中断，请检查网络后重试。')
  assert.equal(readableProductionOrderError(new ApiError('internal_unknown', 500, 'internal_unknown', 'unknown-1'), '生产单创建失败，请稍后重试。'), '生产单创建失败，请稍后重试。 请求 ID：unknown-1')
  assert.equal(readableProductionOrderError(new ApiError('production_order_attachment_locked', 409, 'production_order_attachment_locked', null), '保存失败'), '当前流程步骤不允许上传此类生产附件，请刷新详情后重试。')
  assert.equal(readableProductionOrderError(new ApiError('production_order_follower_fields_locked', 409, 'production_order_follower_fields_locked', 'save-1'), '保存失败'), '当前流程已锁定跟单 SKU 和生产要求，请刷新后确认当前步骤。 请求 ID：save-1')
})
