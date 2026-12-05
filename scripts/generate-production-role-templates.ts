import ExcelJS from 'exceljs'
import { creationGridAttachmentColumns, creationGridColumns } from '../web/src/productionOrderGridModel.js'

for (const [role, label] of [['design_dev', '设计开发'], ['quoter', '报价员']] as const) {
  const workbook = new ExcelJS.Workbook()
  const sheet = workbook.addWorksheet('生产单')
  const columns = creationGridColumns(role)
  const images = creationGridAttachmentColumns(role).filter(({ slot }) => slot !== 'dxfFiles')
  sheet.addRow([...columns.map(({ label }) => label), ...images.map(({ label }) => label)])
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF222B45' } }
  sheet.columns.forEach((column) => { column.width = 20 })
  const options = workbook.addWorksheet('_选项', { state: 'veryHidden' })
  columns.forEach((column, index) => {
    if (!column.options) return
    column.options.forEach((value, offset) => { options.getCell(offset + 1, index + 1).value = value })
    const letter = sheet.getColumn(index + 1).letter
    for (let row = 2; row <= 101; row++) sheet.getCell(row, index + 1).dataValidation = {
      type: 'list', allowBlank: true, formulae: ["'_选项'!$" + letter + '$1:$' + letter + '$' + column.options.length],
      showErrorMessage: true, error: '请从下拉选项选择。',
    }
  })
  const notes = workbook.addWorksheet('填写说明')
  notes.getColumn(1).width = 110
  for (const text of [
    label + '建单身份专用；导入只生成页面草稿，不直接创建生产单。',
    '订单类型、紧急程度、下单数量、款式、材质、生产要求及产品图按正常生产单规则补齐。大货须选择是否确认版种。',
    '图片请嵌入对应单元格；产品图、包装图、CAD图分别保存。',
    '创建后进入工费报价处理，仍需提交老板审核；不会自动审核通过。',
    '供应商参考价/核定工费沿用原模板的初始价格映射，不计算合计，不推断含料范围。旧表参考合计仅供参考。',
    '供应商须匹配现有供应商名册；资料可以留空后在工费补齐，提交审核前须满足现有负责人校验。',
  ]) notes.addRow([text])
  await workbook.xlsx.writeFile('web/public/生产单表格导入模板-' + label + '.xlsx')
}
