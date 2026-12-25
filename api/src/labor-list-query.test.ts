import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseContractColumnFilters,
  parseLaborColumnFilters,
  parseListPage,
  parseSortField,
  parseWorkspaceSearchTerms,
  payloadFieldTextSql,
  payloadNumericSql,
  laborSortExpressions,
  laborColumnFilterExpressions,
  laborConfirmedAmountSql,
  laborFinalPlateFeeSql,
  laborPlateFeeSql,
  laborPurchaseCostSql,
  laborQuoteInfoPurchaseCostSql,
  laborSearchExpression,
  laborSearchCondition,
  contractSearchExpression,
  contractSearchCondition,
  laborRelatedQuoteJoins,
  laborListMaterialSql,
  laborListRequirementsSql,
  laborListStyleSql,
  laborFromSql,
  contractFromSql,
  contractSortExpressions,
  contractColumnFilterExpressions,
  laborCategories,
  laborCategorySql,
} from './labor-list-query.js'

test('labor categories classify order type and legacy imports', () => {
  assert.deepEqual(laborCategories, ['bulk', 'sample', 'legacy', 'bitable', 'closed', 'voided'])
  assert.match(laborCategorySql.bulk, /订单类型/)
  assert.match(laborCategorySql.sample, /订单类型/)
  assert.match(laborCategorySql.legacy, /legacy_labor_id/)
  assert.match(laborCategorySql.bitable, /feishu_record_id/)
  assert.match(laborCategorySql.closed, /已结单/)
  assert.match(laborCategorySql.voided, /已作废/)
})

test('supplier notes support text filtering and sorting with the same active comment sources', () => {
  const filters = [{ field: 'supplierNotes', values: ['保留字样'] }]
  assert.deepEqual(parseLaborColumnFilters(JSON.stringify(filters)), filters)
  assert.equal(parseSortField('supplierNotes', laborSortExpressions), 'supplierNotes')
  const expression = (laborColumnFilterExpressions as Record<string, { expression: string }>).supplierNotes?.expression ?? ''
  assert.equal((laborSortExpressions as Record<string, string>).supplierNotes, expression)
  assert.match(expression, /FROM labor_comments/)
  assert.match(expression, /JOIN quote_comments c ON c\.quote_id = linked_quote\.id/)
  assert.match(expression, /comment_type = 'supplier_note'/)
  assert.match(expression, /withdrawn_at IS NULL/)
  assert.match(expression, /deleted_at IS NULL/)
  assert.doesNotMatch(expression, /supplierNote|供应商备注|private/)
  assert.equal(parseContractColumnFilters(JSON.stringify(filters)), null)
})

test('payload field SQL extracts only the requested field before decoding it', () => {
  const sql = payloadFieldTextSql('pq.payload', 'SKU')
  assert.equal(sql, "aibj_workspace_field_text(pq.payload #> '{fields,SKU}')")
})

test('payload numeric SQL strips non-numeric characters before casting', () => {
  const sql = payloadNumericSql('pq.payload', '数量')
  assert.match(sql, /regexp_replace/)
  assert.match(sql, /'\[\^0-9.-]'/)
  assert.match(sql, /::numeric/)
})

test('parseLaborColumnFilters accepts known fields and rejects unknown or invalid payloads', () => {
  assert.deepEqual(parseLaborColumnFilters(undefined), [])
  assert.deepEqual(parseLaborColumnFilters(JSON.stringify([{ field: 'laborType', values: ['原始工费'] }])), [
    { field: 'laborType', values: ['原始工费'] },
  ])
  assert.deepEqual(parseLaborColumnFilters(JSON.stringify([{ field: 'orderStatus', values: ['已下发供应商'] }])), [
    { field: 'orderStatus', values: ['已下发供应商'] },
  ])
  assert.deepEqual(laborColumnFilterExpressions.orderStatus.options, ['未下发供应商', '已下发供应商', '合同已变更', '撤回工费审核', '已作废'])
  assert.deepEqual(parseLaborColumnFilters(JSON.stringify([{ field: 'quantity', values: ['10'], operator: 'greaterThan' }])), [
    { field: 'quantity', values: ['10'], operator: 'greaterThan' },
  ])
  assert.deepEqual(parseLaborColumnFilters(JSON.stringify([{ field: 'materialStyle', values: ['S925'], secondaryValues: ['戒指'] }])), [
    { field: 'materialStyle', values: ['S925'], secondaryValues: ['戒指'] },
  ])
  assert.equal(parseLaborColumnFilters(JSON.stringify([{ field: 'unknown', values: ['x'] }])), null)
  assert.equal(parseLaborColumnFilters(JSON.stringify([{ field: 'laborType', values: [] }])), null)
  assert.equal(parseLaborColumnFilters('{not-json'), null)
})

test('parseContractColumnFilters accepts contract fields and rejects quote-only fields', () => {
  assert.deepEqual(parseContractColumnFilters(JSON.stringify([{ field: 'contractStatus', values: ['未下发供应商'] }])), [
    { field: 'contractStatus', values: ['待下发'] },
  ])
  assert.deepEqual(contractColumnFilterExpressions.contractStatus.options, ['待下发', '已下发', '变更待下发', '变更已重发', '待提交变更', '已作废'])
  assert.deepEqual(parseContractColumnFilters(JSON.stringify([{ field: 'contractStatus', values: ['合同已变更', '已变更未下发'] }])), [
    { field: 'contractStatus', values: ['变更待下发'] },
  ])
  assert.deepEqual(parseContractColumnFilters(JSON.stringify([{ field: 'sku', values: ['GZR'] }])), [
    { field: 'sku', values: ['GZR'] },
  ])
  assert.equal(parseContractColumnFilters(JSON.stringify([{ field: 'laborStatus', values: ['审核通过'] }])), null)
  assert.equal(parseContractColumnFilters(JSON.stringify([{ field: 'productSupplier', values: ['SKU'], operator: 'after' }])), null)
})

test('parseWorkspaceSearchTerms lowercases, slices to 100 characters and keeps at most 8 terms', () => {
  assert.deepEqual(parseWorkspaceSearchTerms('  SKU-1   供应商 '), ['sku-1', '供应商'])
  const long = `${'a'.repeat(80)} ${'b'.repeat(80)}`
  const terms = parseWorkspaceSearchTerms(long)
  assert.equal(terms.join(' ').length <= 100, true)
  assert.deepEqual(parseWorkspaceSearchTerms(['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9'].join(' ')), [
    't1', 't2', 't3', 't4', 't5', 't6', 't7', 't8',
  ])
})

test('parseListPage defaults to page 1 and pageSize 10 with a 500-row cap', () => {
  assert.deepEqual(parseListPage({}), { page: 1, pageSize: 10 })
  assert.deepEqual(parseListPage({ page: '0', pageSize: '999' }), { page: 1, pageSize: 500 })
  for (const pageSize of [100, 200, 500]) {
    assert.deepEqual(parseListPage({ page: '2', pageSize: String(pageSize) }), { page: 2, pageSize })
  }
  assert.deepEqual(parseListPage({ page: '3', pageSize: '20' }), { page: 3, pageSize: 20 })
})

test('parseSortField accepts known columns and rejects unknown ones', () => {
  assert.equal(parseSortField(undefined, laborSortExpressions), undefined)
  assert.equal(parseSortField('updatedAt', laborSortExpressions), 'updatedAt')
  assert.equal(parseSortField('sku', laborSortExpressions), 'sku')
  assert.equal(parseSortField('materialStyle', laborSortExpressions), 'materialStyle')
  assert.equal(parseSortField('not-a-field', laborSortExpressions), null)
  assert.equal(parseSortField('sku', contractSortExpressions), 'sku')
  assert.equal(parseSortField('ownerConfirmedAt', contractSortExpressions), 'ownerConfirmedAt')
  assert.equal(parseSortField('exportedAt', contractSortExpressions), 'exportedAt')
  assert.equal(parseSortField('materialStyle', contractSortExpressions), 'materialStyle')
  assert.equal(parseSortField('productSupplier', contractSortExpressions), null)
})

test('labor and contract lists filter and search materialStyle from payload 材质 and 款式', () => {
  assert.equal(laborColumnFilterExpressions.materialStyle.type, 'dualSelect')
  assert.equal(contractColumnFilterExpressions.materialStyle.type, 'dualSelect')
  assert.match(laborColumnFilterExpressions.materialStyle.expression, /材质/)
  assert.match(laborColumnFilterExpressions.materialStyle.secondaryExpression ?? '', /款式/)
  assert.match(laborSortExpressions.materialStyle, /CONCAT_WS\('·'/)
  assert.match(laborSearchExpression, /材质/)
  assert.match(laborSearchExpression, /款式/)
  assert.doesNotMatch(laborSearchExpression, /business_record_ids/)
  assert.doesNotMatch(contractSearchExpression, /business_record_ids/)
})

test('labor and contract search query their own business ids and the linked records on contracts', () => {
  const values: string[] = []
  const add = (value: string) => { values.push(value); return `$${values.length}` }
  const normal = laborSearchCondition('银', add)
  assert.match(normal, /材质/)
  assert.doesNotMatch(normal, /business_record_ids/)
  const laborId = laborSearchCondition('gf202611020001', add)
  assert.match(laborId, /module = 'labor'/)
  assert.match(laborId, /record_id = l\.id/)
  assert.equal(values.at(-1), 'GF202611020001%')
  const contractValues: string[] = []
  const contractAdd = (value: string) => { contractValues.push(value); return `$${contractValues.length}` }
  const contractId = contractSearchCondition('ht202611020001', contractAdd)
  assert.match(contractId, /module = 'contract'/)
  assert.match(contractId, /record_id = c\.id/)
  assert.equal(contractValues.at(-1), 'HT202611020001%')
  const contractLinkedLabor = contractSearchCondition('gf202611020001', contractAdd)
  assert.match(contractLinkedLabor, /module = 'labor'/)
  assert.match(contractLinkedLabor, /record_id = l\.id/)
  const contractLinkedProduction = contractSearchCondition('sc202611020001', contractAdd)
  assert.match(contractLinkedProduction, /module = 'production'/)
  assert.match(contractLinkedProduction, /production_order\.production_order_id/)
})

test('labor and contract lists use the same 生产要求 fallback as detail', () => {
  assert.equal(laborColumnFilterExpressions.productionRequirements.expression, laborListRequirementsSql)
  assert.equal(laborSortExpressions.productionRequirements, laborListRequirementsSql)
  assert.equal(contractColumnFilterExpressions.productionRequirements.expression, laborListRequirementsSql)
  assert.equal(contractSortExpressions.productionRequirements, laborListRequirementsSql)
  assert.match(laborListRequirementsSql, /pq\.payload/)
  assert.match(laborListRequirementsSql, /related_quote\.payload/)
  assert.match(laborListRequirementsSql, /生产要求/)
  assert.match(laborListRequirementsSql, /产品描述/)
  assert.match(laborSearchExpression, /产品描述/)
})

test('labor and contract lists join related jewelry quote then latest calculation for 材质·款式', () => {
  assert.match(laborRelatedQuoteJoins, /LEFT JOIN LATERAL/)
  assert.match(laborRelatedQuoteJoins, /FROM quotes q/)
  assert.match(laborRelatedQuoteJoins, /quote_calculations c/)
  assert.match(laborRelatedQuoteJoins, /q\.feishu_record_id/)
  assert.match(laborRelatedQuoteJoins, /关联报价ID/)
  assert.ok(laborListMaterialSql.includes(payloadFieldTextSql('related_quote.payload', '材质')))
  assert.ok(laborListMaterialSql.includes(payloadFieldTextSql("(related_quote.calculation_inputs->'inputs')", '材质')))
  assert.ok(laborListStyleSql.includes(payloadFieldTextSql('related_quote.payload', '款式')))
  assert.ok(laborListStyleSql.includes(payloadFieldTextSql("(related_quote.calculation_inputs->'inputs')", '款式')))
  assert.match(laborFromSql, /related_quote ON true/)
  assert.match(contractFromSql, /related_quote ON true/)
  assert.equal(laborColumnFilterExpressions.material.expression, laborListMaterialSql)
  assert.equal(laborColumnFilterExpressions.style.expression, laborListStyleSql)
  assert.equal(contractColumnFilterExpressions.material.expression, laborListMaterialSql)
  assert.equal(contractColumnFilterExpressions.style.expression, laborListStyleSql)
})

test('labor list 最终价格 filter and sort use final_price, not calculation final_amount', () => {
  assert.equal(laborColumnFilterExpressions.finalAmount.expression, laborConfirmedAmountSql)
  assert.equal(laborSortExpressions.finalAmount, laborConfirmedAmountSql)
  assert.equal(contractColumnFilterExpressions.finalPrice.expression, laborConfirmedAmountSql)
  assert.match(laborConfirmedAmountSql, /l\.final_price/)
  assert.match(laborConfirmedAmountSql, /工费/)
  assert.doesNotMatch(laborConfirmedAmountSql, /l\.final_amount/)
})

test('labor salesperson column supports filtering and sorting with related quote priority', () => {
  const expression = laborColumnFilterExpressions.salesperson.expression
  assert.match(expression, /related_quote\.payload #>> '\{fields,业务员,0,name\}'/)
  assert.match(expression, /pq\.payload #>> '\{fields,业务员,0,name\}'/)
  assert.ok(expression.indexOf('related_quote.payload') < expression.indexOf('pq.payload'))
  assert.equal(laborSortExpressions.salesperson, expression)
  assert.ok(laborSearchExpression.includes(expression))
  assert.deepEqual(parseLaborColumnFilters(JSON.stringify([{ field: 'salesperson', values: ['业务员甲'] }])), [
    { field: 'salesperson', values: ['业务员甲'] },
  ])
})

test('labor list 版费 and 最终版费 filter and sort use payload and final_plate_fee', () => {
  assert.equal(laborColumnFilterExpressions.plateFee.expression, laborPlateFeeSql)
  assert.equal(laborSortExpressions.plateFee, laborPlateFeeSql)
  assert.match(laborPlateFeeSql, /业务报给客户的版费/)
  assert.equal(laborColumnFilterExpressions.finalPlateFee.expression, laborFinalPlateFeeSql)
  assert.equal(laborSortExpressions.finalPlateFee, laborFinalPlateFeeSql)
  assert.equal(contractColumnFilterExpressions.finalPlateFee.expression, laborFinalPlateFeeSql)
  assert.match(laborFinalPlateFeeSql, /l\.final_plate_fee/)
  assert.match(laborFinalPlateFeeSql, /给供应商的版费/)
})

test('labor list 采购成本 filter and sort use related jewelry quote then 报价信息', () => {
  assert.equal(laborColumnFilterExpressions.purchaseCost.expression, laborPurchaseCostSql)
  assert.equal(laborSortExpressions.purchaseCost, laborPurchaseCostSql)
  assert.equal('purchaseCost' in contractColumnFilterExpressions, false)
  assert.match(laborPurchaseCostSql, /FROM quotes q/)
  assert.match(laborPurchaseCostSql, /q\.final_amount/)
  assert.match(laborPurchaseCostSql, /关联报价ID/)
  assert.match(laborPurchaseCostSql, /采购成本/)
  assert.match(laborQuoteInfoPurchaseCostSql, /报价信息/)
  assert.doesNotMatch(laborPurchaseCostSql, /l\.final_amount/)
})

test('contract entry time drives Shanghai date filters, sorting and historical fallback', () => {
  assert.equal(contractColumnFilterExpressions.ownerConfirmedAt.type, 'date')
  assert.match(contractColumnFilterExpressions.ownerConfirmedAt.expression, /AT TIME ZONE 'Asia\/Shanghai'/)
  assert.match(contractSortExpressions.ownerConfirmedAt, /老板已确认的时间/)
  assert.match(contractSortExpressions.ownerConfirmedAt, /合同模块进入时间/)
  assert.match(contractSortExpressions.ownerConfirmedAt, /production_order\.confirm_supplier/)
  assert.match(contractSortExpressions.ownerConfirmedAt, /skipLaborConfirmation/)
  assert.match(contractSortExpressions.ownerConfirmedAt, /labor\.approve/)
  assert.match(contractSortExpressions.ownerConfirmedAt, /c\.created_at/)
  assert.match(contractSortExpressions.ownerConfirmedAt, /timestamptz/)
})

test('contract exportedAt date filter uses Shanghai calendar date and payload 合同导出时间', () => {
  assert.equal(contractColumnFilterExpressions.exportedAt.type, 'date')
  assert.match(contractColumnFilterExpressions.exportedAt.expression, /AT TIME ZONE 'Asia\/Shanghai'/)
  assert.match(contractSortExpressions.exportedAt, /合同导出时间/)
  assert.match(contractSortExpressions.exportedAt, /timestamptz/)
})

test('contract status and labor type filters treat blanks as 未下发 and 原始工费', () => {
  assert.match(contractColumnFilterExpressions.contractStatus.expression, /未下发/)
  assert.match(contractColumnFilterExpressions.laborType.expression, /原始工费/)
  assert.equal(contractColumnFilterExpressions.contractStatus.expression, contractSortExpressions.contractStatus)
  assert.equal(contractColumnFilterExpressions.laborType.expression, contractSortExpressions.laborType)
})


test('order type display, filtering, sorting and search reuse category SQL', () => {
  const expression = laborColumnFilterExpressions.orderType.expression
  assert.deepEqual(laborColumnFilterExpressions.orderType.options, ['大货', '样品'])
  assert.equal(laborSortExpressions.orderType, expression)
  assert.ok(laborCategorySql.bulk.includes(expression))
  assert.ok(laborSearchExpression.includes(expression))
  assert.deepEqual(parseLaborColumnFilters(JSON.stringify([{ field: 'orderType', values: ['样品'] }])), [
    { field: 'orderType', values: ['样品'] },
  ])
})
