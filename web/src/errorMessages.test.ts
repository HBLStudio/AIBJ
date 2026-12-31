import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, ResponseBodyTimeoutError, ResponseBodyTooLargeError } from './apiClient'
import { IMAGE_TOO_SMALL_MESSAGE } from './uploadLimits'
import { combinedSaveError, readableApiError } from './errorMessages'

test('changed contract export data explains that the operation did not run and preserves request tracing', () => {
  const message = '合同资料或状态已变化，本次未执行，请刷新后核对。'
  assert.equal(readableApiError(new ApiError('changed', 409, 'contract_export_changed', null), '导出失败'), message)
  assert.equal(readableApiError(new ApiError('changed', 409, 'contract_export_changed', 'contract-change-1'), '导出失败'),
    `${message} 请求 ID：contract-change-1`)
})

test('invalid quotation casting weight explains how to correct it and preserves request tracing', () => {
  const message = '倒模重量必须是明确的非负数字，不能包含范围或说明文字，请确认后重新填写并保存。'
  assert.equal(
    readableApiError(new ApiError('quote_casting_weight_invalid', 400, 'quote_casting_weight_invalid', null), '保存报价失败'),
    message,
  )
  assert.equal(
    readableApiError(new ApiError('quote_casting_weight_invalid', 400, 'quote_casting_weight_invalid', 'weight-1'), '审核报价失败'),
    `${message} 请求 ID：weight-1`,
  )
})

test('maps production CAD submit without files to a readable message', () => {
  assert.equal(
    readableApiError(new ApiError('production_order_cad_required', 400, 'production_order_cad_required', null), '操作失败'),
    '请先上传CAD图再提交。',
  )
  assert.equal(
    readableApiError(new ApiError('production_order_handler_required', 400, 'production_order_handler_required', null), '创建失败'),
    '请选择跟单员。',
  )
  assert.equal(
    readableApiError(new ApiError('production_order_labor_confirmation_required', 400, 'production_order_labor_confirmation_required', null), '操作失败'),
    '请选择是否需要确认工费。',
  )
  assert.equal(
    readableApiError(new ApiError('production_order_follower_sku_required', 400, 'production_order_follower_sku_required', null), '操作失败'),
    '请填写跟单 SKU。',
  )
  assert.equal(
    readableApiError(new ApiError('production_order_follower_requirements_required', 400, 'production_order_follower_requirements_required', null), '操作失败'),
    '请填写跟单生产要求。',
  )
  assert.equal(
    readableApiError(new ApiError('production_order_bulk_conversion_sample_only', 409, 'production_order_bulk_conversion_sample_only', null), '操作失败'),
    '只有样品确认流程可以转为大货。',
  )
})

test('supplier confirmation explains every deferred order choice that must be saved', () => {
  assert.equal(
    readableApiError(new ApiError('production_order_supplier_details_required', 400, 'production_order_supplier_details_required', null), '操作失败'),
    '请先补齐并保存订单类型、下单数量及是否需要提供产品影像；大货还需选择是否需要确认版种，再确认供应商。',
  )
})

test('production return errors use the same next-step wording as the menu', () => {
  assert.equal(
    readableApiError(new ApiError('batch action', 400, 'production_order_batch_action_forbidden', null), '退回失败'),
    '请逐单退回给跟单员重新确认供应商。',
  )
  const message = readableApiError(new ApiError('forbidden', 403, 'contract_update_labor_forbidden', null), '退回失败')
  assert.match(message, /退回给报价员重新核算/)
})

test('maps browser transport failures to a readable message', () => {
  assert.equal(readableApiError(new TypeError('Failed to fetch'), '创建失败，请稍后重试。'), '网络连接中断，请检查网络后重试。')
  assert.equal(readableApiError(new TypeError('NetworkError when attempting to fetch resource.'), '创建失败，请稍后重试。'), '网络连接中断，请检查网络后重试。')
})

test('maps image_too_small to a readable product-image message', () => {
  assert.equal(
    readableApiError(new ApiError('image_too_small', 400, 'image_too_small', null), '报价提交失败'),
    IMAGE_TOO_SMALL_MESSAGE,
  )
})

test('maps image_too_many to a readable batch-upload message', () => {
  assert.equal(
    readableApiError(new ApiError('image_too_many', 400, 'image_too_many', 'req-too-many'), '报价提交失败'),
    '一次最多上传 100 张图片，请拆成多批后再提交。 请求 ID：req-too-many',
  )
})

test('maps data workspace change log errors to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('reference_change_log_unavailable', 500, 'reference_change_log_unavailable', 'log-1'), '修改日志加载失败'),
    '修改日志暂时不可用，请稍后重试。 请求 ID：log-1',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_change_log_cursor', 400, 'invalid_change_log_cursor', 'log-2'), '修改日志加载失败'),
    '修改日志翻页参数无效，请重新打开后再试。 请求 ID：log-2',
  )
})

test('maps data workspace nav order errors to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('data_workspace_nav_order_invalid', 400, 'data_workspace_nav_order_invalid', 'nav-1'), '表顺序保存失败，请稍后重试。'),
    '表顺序无效，请刷新后重试。 请求 ID：nav-1',
  )
  assert.equal(
    readableApiError(new ApiError('data_workspace_nav_order_unavailable', 500, 'data_workspace_nav_order_unavailable', 'nav-2'), '表顺序保存失败，请稍后重试。'),
    '表顺序暂时无法保存，请稍后重试。 请求 ID：nav-2',
  )
})

test('maps design-dev production order errors to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('design_dev_order_forbidden', 403, 'design_dev_order_forbidden', 'dd-1'), '生产单提交失败'),
    '当前账号没有新建工费单权限。 请求 ID：dd-1',
  )
  assert.equal(
    readableApiError(new ApiError('design_dev_order_origin_forbidden', 403, 'design_dev_order_origin_forbidden', 'dd-1b'), '生产单提交失败'),
    '当前身份不能使用该工费单模板。 请求 ID：dd-1b',
  )
  assert.equal(
    readableApiError(new ApiError('design_dev_orders_invalid', 400, 'design_dev_orders_invalid', 'dd-2'), '生产单提交失败'),
    '工费单内容无效，请检查 SKU、订单类型（样品／大货）、图片及模板后重试。 请求 ID：dd-2',
  )
  assert.equal(
    readableApiError(new ApiError('design_dev_order_casting_weight_invalid', 400, 'design_dev_order_casting_weight_invalid', 'dd-3'), '生产单提交失败'),
    '倒模重量必须是有效的非负数字。 请求 ID：dd-3',
  )
  assert.equal(
    readableApiError(new ApiError('design_dev_order_images_required', 400, 'design_dev_order_images_required', 'dd-4'), '生产单提交失败'),
    '每条设计开发工费单至少需要一张产品图或包装图。 请求 ID：dd-4',
  )
  assert.equal(
    readableApiError(new ApiError('design_dev_supplier_not_in_roster', 400, 'design_dev_supplier_not_in_roster', 'dd-5'), '生产单提交失败'),
    '供应商不在供应商花名册中，请先维护花名册后再提交。 请求 ID：dd-5',
  )
})

test('maps quote urgent quota and admin setting errors to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('quote_urgent_daily_limit', 409, 'quote_urgent_daily_limit', 'urgent-1'), '加急失败'),
    '今日加急次数已用完，请明天再试或联系运维调整限额。 请求 ID：urgent-1',
  )
  assert.equal(
    readableApiError(new ApiError('quote_urgent_quota_unavailable', 503, 'quote_urgent_quota_unavailable', 'urgent-2'), '加急失败'),
    '加急次数暂时无法读取，请稍后重试。 请求 ID：urgent-2',
  )
  assert.equal(
    readableApiError(new ApiError('admin_setting_invalid', 400, 'admin_setting_invalid', 'set-1'), '保存失败'),
    '系统参数无效，请检查后重试。 请求 ID：set-1',
  )
  assert.equal(
    readableApiError(new ApiError('admin_setting_unknown', 400, 'admin_setting_unknown', 'set-2'), '保存失败'),
    '未知的系统参数。 请求 ID：set-2',
  )
  assert.equal(
    readableApiError(new ApiError('admin_settings_unavailable', 503, 'admin_settings_unavailable', 'set-3'), '加载失败'),
    '系统配置暂时不可用，请稍后重试。 请求 ID：set-3',
  )
})

test('maps labor confirmation amount errors to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('labor_final_price_invalid', 400, 'labor_final_price_invalid', 'labor-save-1'), '保存失败'),
    '核定工费必须是不小于 0 的数字。 请求 ID：labor-save-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_final_plate_fee_invalid', 400, 'labor_final_plate_fee_invalid', 'labor-save-2'), '保存失败'),
    '供应商版费必须是不小于 0 的数字。 请求 ID：labor-save-2',
  )
})

test('maps labor batch final results errors to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('labor_batch_final_results_empty', 400, 'labor_batch_final_results_empty', 'labor-batch-1'), '批量修改失败'),
    '请至少填写最终价格或最终版费。 请求 ID：labor-batch-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_final_results_forbidden', 403, 'labor_batch_final_results_forbidden', 'labor-batch-2'), '批量修改失败'),
    '批量修改最终价格和最终版费仅限老板或报价员。 请求 ID：labor-batch-2',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_too_many', 400, 'labor_batch_too_many', 'labor-batch-3'), '批量修改失败'),
    '一次最多修改 100 条工费审核记录。 请求 ID：labor-batch-3',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_delta_invalid', 400, 'labor_batch_delta_invalid', 'labor-batch-4'), '批量修改失败'),
    '增减金额必须大于 0。 请求 ID：labor-batch-4',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_supplier_required', 400, 'labor_batch_supplier_required', 'labor-batch-5'), '批量修改失败'),
    '请选择有效的供应商。 请求 ID：labor-batch-5',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_suppliers_load_failed', 503, 'labor_batch_suppliers_load_failed', 'labor-batch-5b'), '批量修改失败'),
    '有效供应商列表加载失败，请稍后重试。 请求 ID：labor-batch-5b',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_supplier_invalid', 400, 'labor_batch_supplier_invalid', 'labor-batch-6'), '批量修改失败'),
    '供应商不在有效的供应商花名册中，请刷新后重试。 请求 ID：labor-batch-6',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_supplier_ambiguous', 400, 'labor_batch_supplier_ambiguous', 'labor-batch-7'), '批量修改失败'),
    '供应商花名册中存在重复或冲突记录，请先核对供应商。 请求 ID：labor-batch-7',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_purchaser_missing', 400, 'labor_batch_purchaser_missing', 'labor-batch-8'), '批量修改失败'),
    '该供应商未配置有效采购员，请先维护供应商花名册。 请求 ID：labor-batch-8',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_supplier_forbidden', 400, 'labor_batch_supplier_forbidden', 'labor-batch-9'), '批量修改失败'),
    '涨价工费不能通过批量修改供应商。 请求 ID：labor-batch-9',
  )
})

test('maps comment edit and withdraw errors to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('comment_not_editable', 400, 'comment_not_editable', 'comment-edit-1'), '评论修改失败'),
    '审批记录、系统备注和旧报价明细不能撤回或编辑。 请求 ID：comment-edit-1',
  )
  assert.equal(
    readableApiError(new ApiError('comment_update_failed', 500, 'comment_update_failed', 'comment-edit-2'), '评论修改失败'),
    '评论修改失败，请稍后重试。 请求 ID：comment-edit-2',
  )
})

test('maps labor field save failures to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('labor_save_failed', 500, 'labor_save_failed', '0b149bf7-2546-48cb-ac34-db0da3c61585'), '保存失败'),
    '工费审核保存失败，请稍后重试。 请求 ID：0b149bf7-2546-48cb-ac34-db0da3c61585',
  )
  assert.equal(
    readableApiError(new ApiError('labor_detail_save_failed', 500, 'labor_detail_save_failed', 'labor-detail-save-1'), '保存失败'),
    '工费明细保存失败，请稍后重试。 请求 ID：labor-detail-save-1',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_labor_fields', 400, 'invalid_labor_fields', 'labor-fields-1'), '保存失败'),
    '工费字段格式不正确，请检查后重试。 请求 ID：labor-fields-1',
  )
})

test('maps labor detail not found to a readable message', () => {
  assert.equal(
    readableApiError(new ApiError('labor_not_found', 404, 'labor_not_found', 'labor-detail-1'), '工费记录不存在'),
    '工费记录不存在。 请求 ID：labor-detail-1',
  )
})

test('maps workflow next errors to readable messages', () => {
  assert.equal(
    readableApiError(new ApiError('workflow_next_forbidden', 403, 'workflow_next_forbidden', 'wf-next-1'), '查询失败'),
    '当前账号无权查询下一条待处理。 请求 ID：wf-next-1',
  )
  assert.equal(
    readableApiError(new ApiError('workflow_next_unavailable', 503, 'workflow_next_unavailable', 'wf-next-2'), '查询失败'),
    '下一条待处理暂时不可用，请稍后重试。 请求 ID：wf-next-2',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_workflow_record_type', 400, 'invalid_workflow_record_type', 'wf-next-3'), '查询失败'),
    '待处理记录类型无效。 请求 ID：wf-next-3',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_workflow_action', 400, 'invalid_workflow_action', 'wf-next-4'), '查询失败'),
    '待处理动作无效。 请求 ID：wf-next-4',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_workflow_current_record', 400, 'invalid_workflow_current_record', 'wf-next-5'), '查询失败'),
    '当前记录标识无效。 请求 ID：wf-next-5',
  )
})

test('maps labor action and comment permission errors', () => {
  assert.equal(
    readableApiError(new ApiError('labor_status_mismatch', 403, 'labor_status_mismatch', 'labor-status-1'), '操作失败'),
    '当前状态不允许执行此工费操作。 请求 ID：labor-status-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_boss_already_saved', 409, 'labor_boss_already_saved', 'labor-saved-1'), '操作失败'),
    '老板已保存过该工费，不能撤回审核。 请求 ID：labor-saved-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_urgent_too_soon', 409, 'labor_urgent_too_soon', 'labor-urgent-1'), '操作失败'),
    '加急间隔不能短于一小时，请稍后再试。 请求 ID：labor-urgent-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_action_forbidden', 403, 'labor_action_forbidden', 'labor-action-1'), '操作失败'),
    '当前账号无权执行此工费操作。 请求 ID：labor-action-1',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_labor_action', 400, 'invalid_labor_action', 'labor-action-2'), '操作失败'),
    '工费操作无效，请刷新后重试。 请求 ID：labor-action-2',
  )
  assert.equal(
    readableApiError(new ApiError('labor_action_failed', 500, 'labor_action_failed', 'labor-action-3'), '操作失败'),
    '工费状态更新失败，请稍后重试。 请求 ID：labor-action-3',
  )
  assert.equal(
    readableApiError(new ApiError('labor_comment_forbidden', 403, 'labor_comment_forbidden', 'labor-comment-1'), '评论发送失败'),
    '当前账号无权在工费审核中发表评论。 请求 ID：labor-comment-1',
  )
})

test('maps original quoter lock errors', () => {
  assert.equal(
    readableApiError(new ApiError('target_quoter_must_match_original', 400, 'target_quoter_must_match_original', 'quote-lock-1'), '提交失败'),
    '该报价只能提交给原报价员。 请求 ID：quote-lock-1',
  )
})

test('maps quote export errors', () => {
  assert.equal(
    readableApiError(new ApiError('quote_export_forbidden', 403, 'quote_export_forbidden', 'quote-export-1'), '导出失败'),
    '当前账号无权导出报价。 请求 ID：quote-export-1',
  )
  assert.equal(
    readableApiError(new ApiError('quote_export_empty', 400, 'quote_export_empty', 'quote-export-2'), '导出失败'),
    '请先选择要导出的报价记录。 请求 ID：quote-export-2',
  )
  assert.equal(
    readableApiError(new ApiError('quote_export_too_many', 400, 'quote_export_too_many', 'quote-export-3'), '导出失败'),
    '一次最多导出 100 条报价。 请求 ID：quote-export-3',
  )
  assert.equal(
    readableApiError(new ApiError('quote_export_record_forbidden', 403, 'quote_export_record_forbidden', 'quote-export-4'), '导出失败'),
    '所选报价无法导出，请刷新后重试。 请求 ID：quote-export-4',
  )
  assert.equal(
    readableApiError(new ApiError('quote_export_image_unavailable', 502, 'quote_export_image_unavailable', 'quote-export-5'), '导出失败'),
    '报价图片无法下载，导出已取消。 请求 ID：quote-export-5',
  )
  assert.equal(
    readableApiError(new ApiError('quote_export_image_invalid', 400, 'quote_export_image_invalid', 'quote-export-6'), '导出失败'),
    '报价图片格式无法写入 Excel，导出已取消。 请求 ID：quote-export-6',
  )
})

test('maps list select-all errors', () => {
  assert.equal(
    readableApiError(new ApiError('select_all_too_many', 400, 'select_all_too_many', 'select-all-1'), '无法选择全部记录，请重试。'),
    '当前筛选结果超过 5000 条，无法一次全选。请先缩小筛选范围。 请求 ID：select-all-1',
  )
  assert.equal(
    readableApiError(new ApiError('select_all_pricing_filter', 400, 'select_all_pricing_filter', 'select-all-2'), '无法选择全部记录，请重试。'),
    '金价、采购成本或版费筛选暂不支持选择全部记录。请先全选当前页，或去掉这些筛选后再选全部。 请求 ID：select-all-2',
  )
})

test('maps labor reader export errors', () => {
  assert.equal(
    readableApiError(new ApiError('labor_reader_export_forbidden', 403, 'labor_reader_export_forbidden', 'labor-export-1'), '导出失败'),
    '当前账号无权导出工费审核记录。 请求 ID：labor-export-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_reader_export_empty', 400, 'labor_reader_export_empty', 'labor-export-2'), '导出失败'),
    '请先选择要导出的工费审核记录。 请求 ID：labor-export-2',
  )
  assert.equal(
    readableApiError(new ApiError('labor_reader_export_too_many', 400, 'labor_reader_export_too_many', 'labor-export-3'), '导出失败'),
    '一次最多导出 5000 条工费审核记录。 请求 ID：labor-export-3',
  )
  assert.equal(
    readableApiError(new ApiError('labor_reader_export_record_forbidden', 403, 'labor_reader_export_record_forbidden', 'labor-export-4'), '导出失败'),
    '所选工费记录无法导出，请刷新后重试。 请求 ID：labor-export-4',
  )
  assert.equal(
    readableApiError(new ApiError('labor_reader_template_missing', 500, 'labor_reader_template_missing', 'labor-export-5'), '导出失败'),
    '工费审核导出模板缺失，无法导出。 请求 ID：labor-export-5',
  )
  assert.equal(
    readableApiError(new ApiError('labor_reader_export_failed', 500, 'labor_reader_export_failed', 'labor-export-6'), '导出失败'),
    '工费审核导出失败，请稍后重试。 请求 ID：labor-export-6',
  )
})

test('maps contract export errors', () => {
  assert.equal(
    readableApiError(new ApiError('contract_approval_withdrawn', 403, 'contract_approval_withdrawn', null), '导出失败'),
    '老板已撤回审批，需等待老板再次审核通过后才能导出下发合同。',
  )
  assert.equal(
    readableApiError(new ApiError('contract_export_empty', 400, 'contract_export_empty', 'contract-export-1'), '导出失败'),
    '请先选择要导出的合同记录。 请求 ID：contract-export-1',
  )
  assert.equal(
    readableApiError(new ApiError('contract_export_too_many', 400, 'contract_export_too_many', 'contract-export-2'), '导出失败'),
    '一次最多导出 100 条合同。 请求 ID：contract-export-2',
  )
  assert.equal(
    readableApiError(new ApiError('contract_template_missing', 500, 'contract_template_missing', 'contract-export-3'), '导出失败'),
    '供应商合同模板缺失，无法导出。 请求 ID：contract-export-3',
  )
  assert.equal(
    readableApiError(new ApiError('contract_export_record_forbidden', 403, 'contract_export_record_forbidden', 'contract-export-4'), '导出失败'),
    '所选记录无法导出，请刷新后重试。 请求 ID：contract-export-4',
  )
})

test('maps unsupported labor skip during supplier confirmation', () => {
  assert.equal(
    readableApiError(new ApiError('production_order_labor_skip_unsupported', 400, 'production_order_labor_skip_unsupported', 'supplier-1'), '确认失败'),
    '无需工费审核时，供应商必须为易发配件或材质为 K 金，请修改供应商或选择需要工费审核。 请求 ID：supplier-1',
  )
})

test('maps labor and contract list filter errors', () => {
  assert.equal(
    readableApiError(new ApiError('invalid_labor_column_filters', 400, 'invalid_labor_column_filters', 'labor-list-1'), '工费确认队列暂时不可用，请稍后重试。'),
    '工费列筛选条件无效，请清除后重试。 请求 ID：labor-list-1',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_labor_sort_field', 400, 'invalid_labor_sort_field', 'labor-list-2'), '工费确认队列暂时不可用，请稍后重试。'),
    '工费排序字段无效，请重新选择。 请求 ID：labor-list-2',
  )
  assert.equal(
    readableApiError(new ApiError('labor_list_unavailable', 503, 'labor_list_unavailable', 'labor-list-3'), '工费审核队列暂时不可用，请稍后重试。'),
    '工费审核队列暂时不可用，请稍后重试。 请求 ID：labor-list-3',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_contract_column_filters', 400, 'invalid_contract_column_filters', 'contract-list-1'), '合同下单队列暂时不可用，请稍后重试。'),
    '合同列筛选条件无效，请清除后重试。 请求 ID：contract-list-1',
  )
})

test('maps known API errors and keeps request ids', () => {
  assert.equal(
    readableApiError(new ApiError('quote_read_only', 403, 'quote_read_only', 'web-error-1'), '保存失败'),
    '当前报价只读，无法修改。 请求 ID：web-error-1',
  )
})

test('uses the fallback for unknown API errors', () => {
  assert.equal(
    readableApiError(new ApiError('internal_server_error', 500, 'internal_server_error', 'web-error-2'), '保存失败'),
    '保存失败 请求 ID：web-error-2',
  )
})

test('proxy failures explain temporary service unavailability while preserving unsaved content', () => {
  for (const status of [502, 503, 504]) {
    assert.equal(readableApiError(new ApiError('请求失败', status, null, null), '保存失败，请重试。'), '服务暂时不可用，请保留当前未保存内容，稍后重试。')
  }
  assert.equal(readableApiError(new ApiError('请求失败', 503, null, 'proxy-request'), '保存失败'), '服务暂时不可用，请保留当前未保存内容，稍后重试。 请求 ID：proxy-request')
})

test('maps comment loading failures to a readable message with request id', () => {
  assert.equal(
    readableApiError(new ApiError('comment_load_failed', 503, 'comment_load_failed', 'comments-request-1'), '评论加载失败'),
    '评论加载失败，请稍后重试。 请求 ID：comments-request-1',
  )
})

test('maps comment send failures to a readable message with request id', () => {
  assert.equal(
    readableApiError(new ApiError('comment_create_failed', 503, 'comment_create_failed', 'comments-send-1'), '评论发送失败'),
    '评论发送失败，请稍后重试。 请求 ID：comments-send-1',
  )
})

test('maps administrator user list failures to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('admin_users_failed', 503, 'admin_users_failed', 'admin-users-error-1'), '读取用户权限失败'),
    '无法读取用户权限，请稍后重试。 请求 ID：admin-users-error-1',
  )
})

test('maps administrator role assignment errors', () => {
  assert.equal(
    readableApiError(new ApiError('admin_role_invalid', 400, 'admin_role_invalid', 'role-1'), '保存失败'),
    '所选角色无效，请重新选择。 请求 ID：role-1',
  )
  assert.equal(
    readableApiError(new ApiError('last_super_admin', 409, 'last_super_admin', 'role-2'), '保存失败'),
    '不能取消最后一个超级管理员。 请求 ID：role-2',
  )
  assert.equal(
    readableApiError(new ApiError('feishu_role_write_failed', 503, 'feishu_role_write_failed', 'role-3'), '保存失败'),
    '飞书人员表写入失败，本地人员未改动，请稍后重试。 请求 ID：role-3',
  )
  assert.equal(
    readableApiError(new ApiError('admin_employment_save_failed', 503, 'admin_employment_save_failed', 'role-4'), '保存失败'),
    '在职状态保存失败，请稍后重试。 请求 ID：role-4',
  )
  assert.equal(
    readableApiError(new ApiError('admin_default_quoter_invalid', 400, 'admin_default_quoter_invalid', 'role-5'), '保存失败'),
    '所选默认报价员无效，请选择在职的报价员或超级管理员。 请求 ID：role-5',
  )
  assert.equal(
    readableApiError(new ApiError('contact_sync_unavailable', 503, 'contact_sync_unavailable', 'sync-1'), '更新失败'),
    '通讯录同步暂时不可用，请稍后重试。 请求 ID：sync-1',
  )
  assert.equal(
    readableApiError(new ApiError('contact_directory_empty', 503, 'contact_directory_empty', 'sync-2'), '更新失败'),
    '飞书通讯录为空，已停止同步以免误将全员标为离职。 请求 ID：sync-2',
  )
})

test('maps operations metrics failures to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('admin_metrics_unavailable', 503, 'admin_metrics_unavailable', 'ops-metrics-error-1'), '运维数据暂时不可用'),
    '运维指标暂时不可用，请稍后重试。 请求 ID：ops-metrics-error-1',
  )
})

test('maps operations lookup, logs and access-request errors', () => {
  assert.equal(
    readableApiError(new ApiError('admin_lookup_unavailable', 500, 'admin_lookup_unavailable', 'ops-lookup-0'), '查找失败'),
    '记录履历暂时不可用，请稍后重试。 请求 ID：ops-lookup-0',
  )
  assert.equal(
    readableApiError(new ApiError('admin_timeline_unavailable', 500, 'admin_timeline_unavailable', 'ops-timeline-1'), '查找失败'),
    '记录履历暂时不可用，请稍后重试。 请求 ID：ops-timeline-1',
  )
  assert.equal(
    readableApiError(new ApiError('admin_exports_unavailable', 500, 'admin_exports_unavailable', 'ops-export-1'), '导出失败'),
    '导出记录暂时不可用，请稍后重试。 请求 ID：ops-export-1',
  )
  assert.equal(
    readableApiError(new ApiError('export_file_missing', 409, 'export_file_missing', 'ops-export-2'), '下载失败'),
    '导出文件已缺失，无法下载。 请求 ID：ops-export-2',
  )
  assert.equal(
    readableApiError(new ApiError('record_not_found', 404, 'record_not_found', 'ops-record-1'), '查找失败'),
    '找不到这条记录，请确认编号后重试。 请求 ID：ops-record-1',
  )
  assert.equal(
    readableApiError(new ApiError('query_too_short', 400, 'query_too_short', 'ops-lookup-1'), '查找失败'),
    '请输入至少 4 个字符后再查找。 请求 ID：ops-lookup-1',
  )
  assert.equal(
    readableApiError(new ApiError('dead_letter_not_retryable', 409, 'dead_letter_not_retryable', 'ops-retry-1'), '重试失败'),
    '该失败尚未排除根因，不能直接重试。 请求 ID：ops-retry-1',
  )
  assert.equal(
    readableApiError(new ApiError('access_request_already_decided', 409, 'access_request_already_decided', 'ops-access-1'), '处理失败'),
    '该申请已经处理过了。 请求 ID：ops-access-1',
  )
})

test('maps admin access outages to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('admin_access_unavailable', 503, 'admin_access_unavailable', 'admin-access-error-1'), '运维数据暂时不可用'),
    '运维权限校验暂时不可用，请稍后重试。 请求 ID：admin-access-error-1',
  )
})

test('maps quote list outages to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('quote_list_unavailable', 503, 'quote_list_unavailable', 'quote-list-error-1'), '加载报价失败'),
    '报价列表暂时不可用，请稍后重试。 请求 ID：quote-list-error-1',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_quote_column_filters', 400, 'invalid_quote_column_filters', 'b2c170c3-2d04-4f23-b970-25a01b07badb'), '报价列表加载失败，请重试。'),
    '报价筛选条件无效，请重新设置。 请求 ID：b2c170c3-2d04-4f23-b970-25a01b07badb',
  )
})

test('maps quote detail outages to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('quote_detail_load_failed', 503, 'quote_detail_load_failed', 'quote-detail-error-1'), '加载报价详情失败'),
    '报价详情暂时不可用，请稍后重试。 请求 ID：quote-detail-error-1',
  )
})

test('maps reference table outages to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('reference_table_load_failed', 503, 'reference_table_load_failed', 'reference-table-error-1'), '加载参考资料失败'),
    '参考资料暂时不可用，请稍后重试。 请求 ID：reference-table-error-1',
  )
})

test('maps data workspace maintenance errors', () => {
  assert.equal(
    readableApiError(new ApiError('data_workspace_forbidden', 403, 'data_workspace_forbidden', 'data-1'), '无权访问'),
    '当前账号没有数据管理工作台权限。 请求 ID：data-1',
  )
  assert.equal(
    readableApiError(new ApiError('reference_business_id_duplicate', 409, 'reference_business_id_duplicate', 'data-2'), '保存失败'),
    '该业务 ID 已存在，请更换后重试。 请求 ID：data-2',
  )
  assert.equal(
    readableApiError(new ApiError('reference_version_conflict', 409, 'reference_version_conflict', 'data-3'), '保存失败'),
    '记录已被他人更新，请刷新后再保存。 请求 ID：data-3',
  )
  assert.equal(
    readableApiError(new ApiError('reference_material_required', 400, 'reference_material_required', 'data-4'), '保存失败'),
    '请先填写金属材质，ID 会按材质自动生成。 请求 ID：data-4',
  )
  assert.equal(
    readableApiError(new ApiError('reference_shape_pair_required', 400, 'reference_shape_pair_required', 'data-4b'), '保存失败'),
    '请填写石头材质和石头形状。 请求 ID：data-4b',
  )
  assert.equal(
    readableApiError(new ApiError('reference_shape_pair_duplicate', 409, 'reference_shape_pair_duplicate', 'data-4c'), '保存失败'),
    '该石头材质和形状已存在。 请求 ID：data-4c',
  )
  assert.equal(
    readableApiError(new ApiError('reference_images_too_many', 400, 'reference_images_too_many', 'data-5'), '保存失败'),
    '参考图片数量超出上限。 请求 ID：data-5',
  )
  assert.equal(
    readableApiError(new ApiError('reference_images_invalid', 400, 'reference_images_invalid', 'data-6'), '保存失败'),
    '参考图片更新无效，请刷新后重试。 请求 ID：data-6',
  )
  assert.equal(
    readableApiError(new ApiError('reference_image_column_invalid', 400, 'reference_image_column_invalid', 'data-7'), '保存失败'),
    '该列不是图片字段。 请求 ID：data-7',
  )
  assert.equal(
    readableApiError(new ApiError('reference_image_asset_missing', 400, 'reference_image_asset_missing', 'data-8'), '保存失败'),
    '参考图片文件缺失，请重新选择后提交。 请求 ID：data-8',
  )
  assert.equal(
    readableApiError(new ApiError('reference_fill_column_invalid', 400, 'reference_fill_column_invalid', 'data-9'), '保存失败'),
    '该列不能下拉填充。 请求 ID：data-9',
  )
  assert.equal(
    readableApiError(new ApiError('reference_fill_too_many', 400, 'reference_fill_too_many', 'data-10'), '保存失败'),
    '一次最多填充 200 条。 请求 ID：data-10',
  )
  assert.equal(
    readableApiError(new ApiError('reference_paste_too_many', 400, 'reference_paste_too_many', 'data-10b'), '保存失败'),
    '一次最多粘贴 200 行。 请求 ID：data-10b',
  )
  assert.equal(
    readableApiError(new ApiError('reference_paste_column_invalid', 400, 'reference_paste_column_invalid', 'data-10c'), '保存失败'),
    '这些单元格不能粘贴。 请求 ID：data-10c',
  )
  assert.equal(
    readableApiError(new ApiError('data_workspace_view_required', 400, 'data_workspace_view_required', 'data-11'), '删除失败'),
    '至少保留一个视图。 请求 ID：data-11',
  )
  assert.equal(
    readableApiError(new ApiError('data_workspace_views_too_many', 400, 'data_workspace_views_too_many', 'data-12'), '新增失败'),
    '每张表最多保存 40 个视图。 请求 ID：data-12',
  )
  assert.equal(
    readableApiError(new ApiError('data_workspace_views_unavailable', 503, 'data_workspace_views_unavailable', 'data-13'), '视图失败'),
    '视图暂时不可用，已使用本机缓存。 请求 ID：data-13',
  )
  assert.equal(
    readableApiError(new ApiError('invalid_duplicate_key_fields', 400, 'invalid_duplicate_key_fields', 'data-14'), '加载失败'),
    '重复判断所选列无效，请重新选择后重试。 请求 ID：data-14',
  )
})

test('maps quote detail save failures to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('quote_detail_save_failed', 500, 'quote_detail_save_failed', 'detail-save-error-1'), '保存明细失败'),
    '明细保存失败，请稍后重试。 请求 ID：detail-save-error-1',
  )
})

test('maps sync candidate load failures to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('sync_candidates_load_failed', 503, 'sync_candidates_load_failed', 'sync-candidates-error-1'), '加载可同步报价失败'),
    '加载可同步报价失败，请稍后重试。 请求 ID：sync-candidates-error-1',
  )
  assert.equal(
    readableApiError(new ApiError('quote_sync_forbidden', 403, 'quote_sync_forbidden', 'sync-forbidden-1'), '无权同步报价'),
    '当前账号无权同步报价。 请求 ID：sync-forbidden-1',
  )
  assert.equal(
    readableApiError(new ApiError('sync_material_not_allowed', 409, 'sync_material_not_allowed', 'sync-material-1'), '无法同步'),
    '请先选择有效材质。系统现有全部材质均支持同步，明细按材质和款式匹配。 请求 ID：sync-material-1',
  )
  assert.equal(
    readableApiError(new ApiError('sync_material_style_mismatch', 409, 'sync_material_style_mismatch', 'sync-style-1'), '无法同步'),
    '源报价与当前报价的款式不一致。 请求 ID：sync-style-1',
  )
  assert.equal(
    readableApiError(new ApiError('sync_material_group_mismatch', 409, 'sync_material_group_mismatch', 'sync-group-1'), '无法同步'),
    '同步来源须同属 S925、合金、铜、不锈钢一组，或 K金、PT950、PT900一组。 请求 ID：sync-group-1',
  )
  assert.equal(
    readableApiError(new ApiError('batch_sync_material_style_mismatch', 409, 'batch_sync_material_style_mismatch', 'batch-style-1'), '无法同步'),
    '批量同步的报价必须是同一款式，且材质同属 S925/合金/铜/不锈钢，或同属 K金及铂金（9K/10K/14K/18K/24K/PT950/PT900）。 请求 ID：batch-style-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_sync_forbidden', 403, 'labor_sync_forbidden', 'labor-sync-forbidden-1'), '无权同步报价'),
    '当前账号无权在工费审核中同步报价。 请求 ID：labor-sync-forbidden-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_related_quote_already_set', 409, 'labor_related_quote_already_set', 'labor-link-1'), '无法关联'),
    '这条工费已经关联了该报价。 请求 ID：labor-link-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_sync_material_style_mismatch', 409, 'labor_sync_material_style_mismatch', 'labor-sync-style-1'), '无法同步'),
    '工费审核只能同步相同材质和款式的工费记录。 请求 ID：labor-sync-style-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_sync_preview_failed', 503, 'labor_sync_preview_failed', 'labor-sync-preview-1'), '载入同步明细失败'),
    '载入同步明细失败，请稍后重试。 请求 ID：labor-sync-preview-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_sync_material_style_mismatch', 409, 'labor_batch_sync_material_style_mismatch', 'labor-batch-style-1'), '无法同步'),
    '批量同步的工费必须是相同材质和款式，且均可同步。 请求 ID：labor-batch-style-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_batch_sync_preview_failed', 503, 'labor_batch_sync_preview_failed', 'labor-batch-preview-1'), '检查失败'),
    '批量同步工费检查失败，请稍后重试。 请求 ID：labor-batch-preview-1',
  )
  assert.equal(
    readableApiError(new ApiError('labor_sync_apply_failed', 503, 'labor_sync_apply_failed', 'labor-sync-apply-1'), '同步失败'),
    '同步工费失败，请稍后重试。 请求 ID：labor-sync-apply-1',
  )
})

test('maps sync draft persistence failures to retryable messages', () => {
  assert.equal(
    readableApiError(new ApiError('sync_draft_create_failed', 503, 'sync_draft_create_failed', 'sync-create-error-1'), '创建同步草稿失败'),
    '创建同步草稿失败，请稍后重试。 请求 ID：sync-create-error-1',
  )
  assert.equal(
    readableApiError(new ApiError('sync_draft_apply_failed', 500, 'sync_draft_apply_failed', 'sync-apply-error-1'), '保存同步内容失败'),
    '保存同步内容失败，请稍后重试。 请求 ID：sync-apply-error-1',
  )
})

test('maps malformed successful responses to a retryable message', () => {
  assert.equal(
    readableApiError(new ApiError('invalid_api_response', 200, 'invalid_api_response', 'response-error-1'), '加载失败'),
    '服务响应格式异常，请刷新后重试。 请求 ID：response-error-1',
  )
})

test('maps common quote and workflow validation errors consistently', () => {
  const cases = [
    ['quote_pricing_read_only', '当前报价输入为只读，无法修改。'],
    ['silver_price_read_only', '银价仅报价员可填写。'],
    ['gold_price_read_only', '足金金价仅报价员可填写。'],
    ['quote_product_update_failed', '产品信息保存失败，请稍后重试。'],
    ['quote_images_required', '请至少保留一张产品图片。'],
    ['quote_images_not_editable', '仅业务确认和退回业务状态可以修改产品图片。'],
    ['quote_cad_images_not_editable', 'CAD图仅限设计开发在提交审核前替换。'],
    ['quote_cad_images_replace_invalid', 'CAD图替换无效，请刷新后重试。'],
    ['quote_cad_images_update_failed', 'CAD图保存失败，请稍后重试。'],
    ['quote_delete_forbidden', '只能删除自己处于业务确认或退回业务状态的报价。'],
    ['quote_images_update_failed', '产品图片保存失败，请稍后重试。'],
    ['target_quoter_must_differ', '请选择与当前不同的报价员。'],
    ['invalid_quote_column_filters', '报价筛选条件无效，请重新设置。'],
    ['user_inactive', '当前账号已停用，请联系管理员。'],
    ['dead_letter_outbox_not_retryable', '关联同步消息状态已变化，请刷新后再处理。'],
    ['sync_draft_not_found', '同步内容已应用或已过期，请刷新报价后重试。'],
  ] as const
  for (const [code, message] of cases) {
    assert.equal(readableApiError(new ApiError(code, 400, code, null), '通用失败'), message)
  }
})

test('maps acting-role failures with request ids', () => {
  assert.equal(
    readableApiError(new ApiError('invalid_acting_role', 400, 'invalid_acting_role', 'acting-role-error-1'), '身份切换失败'),
    '身份角色无效，请重新选择。 请求 ID：acting-role-error-1',
  )
})

test('keeps request ids on response-body timeout messages', () => {
  assert.equal(
    readableApiError(new ResponseBodyTimeoutError('body-timeout-1'), '加载失败'),
    '等待服务响应超时，结果尚未确认，请保留未保存内容后重试。 请求 ID：body-timeout-1',
  )
})

test('keeps request ids on oversized response messages', () => {
  assert.equal(
    readableApiError(new ResponseBodyTooLargeError(8 * 1024 * 1024, 'body-limit-1'), '加载失败'),
    '响应内容超过 8MB 上限。 请求 ID：body-limit-1',
  )
})

test('keeps the original error when the whole quote save fails', () => {
  const detailError = new ApiError('quote_detail_save_failed', 500, 'quote_detail_save_failed', 'e2e-detail-jsonb-1')
  const error = combinedSaveError(false, detailError, '报价保存失败，请检查后重试')
  assert.equal(error, detailError)
  assert.equal(readableApiError(error, '报价保存失败，请检查后重试'), '明细保存失败，请稍后重试。 请求 ID：e2e-detail-jsonb-1')
})

test('prefixes a partial quote save failure with the specific cause', () => {
  const detailError = new ApiError('quote_detail_save_failed', 500, 'quote_detail_save_failed', 'e2e-detail-jsonb-1')
  const error = combinedSaveError(true, detailError, '报价保存失败，请检查后重试')
  assert.equal(
    error.message,
    '部分内容保存失败：明细保存失败，请稍后重试。 请求 ID：e2e-detail-jsonb-1',
  )
})

test('product field errors retain specific validation details and request IDs', () => {
  assert.equal(
    readableApiError(new ApiError('quote_field_invalid', 400, 'quote_field_invalid', 'field-request', '客户名称不能超过200个字符。'), '保存失败'),
    '客户名称不能超过200个字符。 请求 ID：field-request',
  )
  assert.match(readableApiError(new ApiError('quote_field_invalid', 400, 'quote_field_invalid', null), '保存失败'), /报价字段格式不正确/)
  assert.equal(readableApiError(new ApiError('unknown', 500, 'unknown', null, 'internal detail'), '保存失败'), '保存失败')
})

test('falls back when a quote save fails without a specific error', () => {
  assert.equal(combinedSaveError(false, null, '报价保存失败，请检查后重试').message, '报价保存失败，请检查后重试')
})
