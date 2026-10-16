import assert from 'node:assert/strict'
import test from 'node:test'
import { isHtmlNumberInput, shouldBlockNumberInputStepper } from './numberInputKeyboardOnly'

const numberInput = { tagName: 'INPUT', type: 'number' }
const textInput = { tagName: 'INPUT', type: 'text' }

test('recognizes HTML number inputs', () => {
  assert.equal(isHtmlNumberInput(numberInput), true)
  assert.equal(isHtmlNumberInput(textInput), false)
  assert.equal(isHtmlNumberInput(null), false)
})

test('blocks wheel only while a number input is focused', () => {
  assert.equal(shouldBlockNumberInputStepper({ type: 'wheel', target: numberInput, activeElement: numberInput }), true)
  assert.equal(shouldBlockNumberInputStepper({ type: 'wheel', target: numberInput, activeElement: textInput }), false)
  assert.equal(shouldBlockNumberInputStepper({ type: 'wheel', target: textInput, activeElement: textInput }), false)
})

test('blocks arrow-key stepping on number inputs', () => {
  assert.equal(shouldBlockNumberInputStepper({ type: 'keydown', key: 'ArrowUp', target: numberInput }), true)
  assert.equal(shouldBlockNumberInputStepper({ type: 'keydown', key: 'ArrowDown', target: numberInput }), true)
  assert.equal(shouldBlockNumberInputStepper({ type: 'keydown', key: '1', target: numberInput }), false)
  assert.equal(shouldBlockNumberInputStepper({ type: 'keydown', key: 'ArrowUp', target: textInput }), false)
})
