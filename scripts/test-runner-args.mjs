import path from 'node:path'

export function relativeTestFileArgs(sourceRoot, files) {
  return files.map((file) => path.relative(sourceRoot, file))
}

export function testConcurrencyArgs() {
  return ['--test-concurrency=4']
}
