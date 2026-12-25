import assert from 'node:assert/strict'
import test from 'node:test'
import { PRODUCTION_CUSTOM_EXPORT_FIELDS } from '../../shared/production-custom-export'
import { productionFields } from './productionWorkspaceTypes'
import { productionColumnHelp } from './productionColumnHelp'

test('production list and custom export expose the same complete business field catalog', () => {
  assert.deepEqual(PRODUCTION_CUSTOM_EXPORT_FIELDS, productionFields.map(({ id, label }) => ({ id, label })))
})

test('media search includes the submission timestamp and keeps photo and video help for samples and bulk', () => {
  assert.deepEqual(productionFields.filter(({ label }) => label.includes('影像')).map(({ label }) => label), ['需产品影像', '产品影像', '版种影像', '跟单提交产品影像'])
  assert.match(productionColumnHelp.sampleImages!.meaning, /产品影像/)
  assert.match(productionColumnHelp.sampleImages!.meaning, /样品.*大货/)
  assert.match(productionColumnHelp.sampleImages!.values!, /图片或视频/)
  assert.doesNotMatch(productionColumnHelp.sampleImages!.edit, /当前样品流程/)
})
