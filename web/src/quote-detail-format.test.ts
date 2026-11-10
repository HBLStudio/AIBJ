import assert from 'node:assert/strict'
import test from 'node:test'
import { castingWeightFieldValue, DEFAULT_QUALITY_REQUIREMENT, numericCastingWeight, parseRecognition, qualityRequirementValue } from './quote-detail-format'
import { calculateQuoteCost } from '../../shared/quote-calculation'
import { parseQuoteCastingWeight } from '../../shared/quote-casting-weight'

test('numericCastingWeight accepts only a complete explicit weight and drops units', () => {
  assert.equal(numericCastingWeight('9.2g'), '9.2')
  assert.equal(numericCastingWeight('9.2 g'), '9.2')
  assert.equal(numericCastingWeight('9.2克'), '9.2')
  assert.equal(numericCastingWeight('2.2'), '2.2')
  assert.equal(numericCastingWeight(''), '')
})

test('numericCastingWeight rejects ranges, limits, negatives and non-numeric values for all consumers', () => {
  for (const value of ['2.0g以内', '1-2g', '不超过2克', '约2g', '-2g', '-0.5', '2g3', 'Infinity', NaN, Infinity, -1, {}, ['2g']]) {
    assert.equal(numericCastingWeight(value), '', String(value))
  }
})

test('valid weights retain zero, decimal precision, leading fractions and unfinished decimal input', () => {
  for (const [value, expected] of [['0', '0'], [0, '0'], ['0克', '0'], [' 2.0000 G ', '2.0000'], ['.2500克', '.2500'], ['9.', '9.'], ['0.000000000000000001g', '0.000000000000000001']] as const) {
    assert.equal(numericCastingWeight(value), expected)
    assert.equal(castingWeightFieldValue(value), expected)
  }
})

test('invalid nonempty field and recognition text stays visible without becoming a pricing weight', () => {
  for (const value of ['2.0g以内', '1-2g', '-2g', '不超过2克']) {
    assert.equal(castingWeightFieldValue(value), value)
    assert.equal(parseRecognition(JSON.stringify({ 倒模重量: value })).castingWeight, value)
    assert.equal(parseQuoteCastingWeight(castingWeightFieldValue(value)), null)
  }
})

test('quote draft overlays agree with strict pricing and explicit zero or clearing never falls back', () => {
  const recognitionResult = JSON.stringify({ 倒模重量: '2.0g以内' })
  const recognized = parseRecognition(recognitionResult).castingWeight
  for (const [current, expected] of [[undefined, 0], ['2.0', 858.19], ['0', 0], ['', 0]] as const) {
    const weight = castingWeightFieldValue(current ?? recognized)
    const calculation = calculateQuoteCost('10K', { 材质: '10K', 款式: '戒指', 足金金价: '899', 识别结果: recognitionResult, 倒模重量: weight }, [])
    assert.equal(calculation.breakdown.金值, expected)
  }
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
