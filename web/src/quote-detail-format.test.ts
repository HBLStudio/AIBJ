import assert from 'node:assert/strict'
import test from 'node:test'
import { castingWeightFieldValue, DEFAULT_QUALITY_REQUIREMENT, numericCastingWeight, parseRecognition, qualityRequirementValue } from './quote-detail-format'

test('numericCastingWeight keeps the first decimal and drops units', () => {
  assert.equal(numericCastingWeight('9.2g'), '9.2')
  assert.equal(numericCastingWeight('9.2 g'), '9.2')
  assert.equal(numericCastingWeight('9.2克'), '9.2')
  assert.equal(numericCastingWeight('2.2'), '2.2')
  assert.equal(numericCastingWeight(''), '')
})

test('castingWeightFieldValue does not show g and still allows typing a trailing decimal', () => {
  assert.equal(castingWeightFieldValue('9.2g'), '9.2')
  assert.equal(castingWeightFieldValue('3g'), '3')
  assert.equal(castingWeightFieldValue('3 克'), '3')
  assert.equal(castingWeightFieldValue('0g'), '0')
  assert.equal(castingWeightFieldValue(0), '0')
  assert.equal(castingWeightFieldValue(null), '')
  assert.equal(castingWeightFieldValue('9.'), '9.')
  assert.equal(castingWeightFieldValue('—'), '')
  assert.equal(castingWeightFieldValue(''), '')
})

test('qualityRequirementValue defaults empty and unknown values to 高品质', () => {
  assert.equal(qualityRequirementValue('普通品质'), '普通品质')
  assert.equal(qualityRequirementValue('高品质'), '高品质')
  assert.equal(qualityRequirementValue(''), DEFAULT_QUALITY_REQUIREMENT)
  assert.equal(qualityRequirementValue(null), DEFAULT_QUALITY_REQUIREMENT)
  assert.equal(qualityRequirementValue('未知品质'), DEFAULT_QUALITY_REQUIREMENT)
})

test('parseRecognition defaults 品质要求 to 高品质 when missing', () => {
  assert.equal(parseRecognition(null).qualityRequirement, '高品质')
  assert.equal(parseRecognition('').qualityRequirement, '高品质')
  assert.equal(parseRecognition(JSON.stringify({ 规格: '链长：45cm' })).qualityRequirement, '高品质')
  assert.equal(parseRecognition(JSON.stringify({ 品质要求: '普通品质' })).qualityRequirement, '普通品质')
  assert.equal(parseRecognition(JSON.stringify({ 品质要求: '高品质' })).qualityRequirement, '高品质')
})
