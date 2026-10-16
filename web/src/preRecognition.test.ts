import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parsePreRecognitionSnapshot,
  isPreRecognitionRunning,
  preRecognitionButtonLabel,
  preRecognitionFormDescription,
  preRecognitionHint,
} from './preRecognition.js'

test('caps recognized text at the supplement description limit', () => {
  assert.equal(preRecognitionFormDescription('  抛光  '), '抛光')
  assert.equal(preRecognitionFormDescription('   '), null)
  assert.equal(preRecognitionFormDescription('x'.repeat(2_001))?.length, 2_000)
})

test('parses a job snapshot and labels the button', () => {
  assert.equal(parsePreRecognitionSnapshot({ jobId: 'job-1', clientProductId: 'product-1', status: 'completed', outputResult: '抛光' })?.outputResult, '抛光')
  assert.equal(parsePreRecognitionSnapshot({ jobId: 'job-1', status: 'completed' }), null)
  assert.equal(parsePreRecognitionSnapshot({ jobId: 'job-1', clientProductId: 'product-1', status: 'other' }), null)
  assert.equal(preRecognitionButtonLabel('idle', false), 'AI识别')
  assert.equal(preRecognitionButtonLabel('waiting_ai', false), '识别中')
  assert.equal(preRecognitionButtonLabel('failed', false), '重试')
  assert.equal(preRecognitionButtonLabel('completed', true), '识别中')
  assert.equal(isPreRecognitionRunning('idle', false), false)
  assert.equal(isPreRecognitionRunning('pending', false), true)
  assert.equal(isPreRecognitionRunning('waiting_ai', false), true)
  assert.equal(isPreRecognitionRunning('failed', false), false)
  assert.equal(isPreRecognitionRunning('completed', false), false)
  assert.equal(isPreRecognitionRunning('idle', true), true)
  assert.equal(preRecognitionHint('pending'), '识别中，完成后会覆盖补充描述。')
  assert.equal(preRecognitionHint('idle'), '')
})
