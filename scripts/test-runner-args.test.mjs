import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { relativeTestFileArgs, testConcurrencyArgs } from './test-runner-args.mjs'

test('test runner uses short relative paths without changing resolved files', () => {
  const sourceRoot = path.join(os.tmpdir(), 'aibj-workspace', 'api')
  const files = Array.from({ length: 434 }, (_, index) =>
    path.join(sourceRoot, 'src', `case-${String(index).padStart(3, '0')}.test.ts`),
  )

  const args = relativeTestFileArgs(sourceRoot, files)

  assert.equal(args.length, files.length)
  assert.ok(args.every((arg, index) => !path.isAbsolute(arg) && path.resolve(sourceRoot, arg) === files[index]))
  const relativeCommandLength = args.reduce((total, arg) => total + arg.length + 3, 1024)
  assert.ok(relativeCommandLength < 32_767)
})

test('test runner bounds file-level parallelism to keep local HTTP tests deterministic', () => {
  assert.deepEqual(testConcurrencyArgs(), ['--test-concurrency=4'])
})
