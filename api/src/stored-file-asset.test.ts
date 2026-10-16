import assert from 'node:assert/strict'
import test from 'node:test'
import { isStoredFileAssetId } from './stored-file-asset.js'

test('local file assets are UUID ids, not Feishu tokens', () => {
  assert.equal(isStoredFileAssetId('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'), true)
  assert.equal(isStoredFileAssetId('CvdXbRmRjoisaxx3brYc9ObInDc'), false)
  assert.equal(isStoredFileAssetId('prod-1'), false)
  assert.equal(isStoredFileAssetId(''), false)
})
