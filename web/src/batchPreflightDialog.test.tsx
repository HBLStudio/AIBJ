import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'batch-preflight-dialog', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { BatchPreflightDialog } = await ssr.import('./BatchPreflightDialog.tsx', import.meta.url) as typeof import('./BatchPreflightDialog')

test('BatchPreflightDialog renders split summary, ineligible details, owner, detail links and skip button for partial eligibility', () => {
  const html = renderToStaticMarkup(createElement(BatchPreflightDialog, {
    title: '下发供应商（导出文件）',
    actionLabel: '下发',
    result: {
      action: 'contract.export',
      total: 3,
      eligible: [
        { id: 'c-1', businessNo: 'HT202612080001', sku: 'SKU-001' },
        { id: 'c-2', businessNo: 'HT202612080002', sku: 'SKU-002' },
      ],
      ineligible: [
        {
          id: 'c-3',
          businessNo: 'HT202612080003',
          sku: 'SKU-003',
          reason: '合同处于待提交变更状态，需重新审核通过后才能下发',
          ownerName: '采购甲',
          detailUrl: '/supplier-contracts/HT202612080003',
        },
      ],
    },
    onProceedEligible: () => {},
    onCancel: () => {},
  }))

  assert.match(html, /下发供应商（导出文件） · 批量预检结果/)
  assert.match(html, /共勾选 3 条/)
  assert.match(html, /2 条/)
  assert.match(html, /1 条/)
  assert.match(html, /HT202612080003/)
  assert.match(html, /\/supplier-contracts\/HT202612080003/)
  assert.match(html, /SKU：SKU-003/)
  assert.match(html, /责任人：采购甲/)
  assert.match(html, /合同处于待提交变更状态/)
  assert.match(html, /同时取消勾选无法办理的 1 条异常项/)
  assert.match(html, /跳过异常项，仅下发合格的 2 条/)
  assert.doesNotMatch(html, /<button[^>]*\sdisabled(?:=""|\s|>)[^>]*>跳过异常项/)
})

test('BatchPreflightDialog disables primary button and lists all blockers when zero records are eligible', () => {
  const html = renderToStaticMarkup(createElement(BatchPreflightDialog, {
    title: '批量转生产单',
    actionLabel: '转生产单',
    result: {
      action: 'quote.create_production',
      total: 2,
      eligible: [],
      ineligible: [
        {
          id: 'q-1',
          businessNo: 'BJ202612080001',
          sku: 'Q-SKU-1',
          reason: '当前状态为「业务审核中」，仅报价审核通过的单据可创建生产单',
          ownerName: '业务甲',
          detailUrl: '/quotes/rec-1',
        },
        {
          id: 'q-2',
          businessNo: 'BJ202612080002',
          sku: '',
          reason: '报价单不存在或不属于当前业务员范围',
        },
      ],
    },
    onProceedEligible: () => {},
    onCancel: () => {},
  }))

  assert.match(html, /暂无可办理单据/)
  assert.match(html, /disabled=""[^>]*>暂无可办理单据|disabled[^>]*>暂无可办理单据/)
  assert.match(html, /请先处理上述异常单据后再重试/)
  assert.doesNotMatch(html, /同时取消勾选/)
  assert.match(html, /BJ202612080001/)
  assert.match(html, /SKU：未填写/)
})
