import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'

// Read-only reconstruction of the original experiment. Never rewrites its
// fragments, shortened report, or installed executable.
export async function inspectOriginalLoggingEvidence(directory) {
  const original = JSON.parse(await readFile(path.join(directory, 'WrapperRace.json'), 'utf8'))
  const names = (await readdir(path.join(directory, 'WrapperRace'))).filter(name => name.endsWith('.log')).sort()
  const ids = [], files = []
  for (const name of names) {
    const bytes = await readFile(path.join(directory, 'WrapperRace', name))
    const records = [...bytes.toString('latin1').matchAll(/(?:^|\n)([0-9]{6}):/g)].map(match => Number(match[1]))
    files.push({ name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), records: records.length })
    ids.push(...records)
  }
  const requested = 50100, unique = new Set(ids)
  const missing = Array.from({ length: requested }, (_, i) => i).filter(i => !unique.has(i))
  assert.equal(ids.length, original.records)
  assert.equal(ids.length - unique.size, original.duplicates)
  assert.equal(missing.length, original.missingCount)
  assert.deepEqual(missing.slice(0, original.missing.length), original.missing)
  assert.equal(files.reduce((sum, file) => sum + file.bytes, 0), original.totalBytes)
  assert.ok(ids.every(id => id >= 0 && id < requested))
  return {
    schemaVersion: 1, source: 'original-experiment-not-rerun',
    conclusion: 'unsafe-active-rename-remains-disabled',
    requested, recovered: ids.length, missing, duplicates: ids.length - unique.size,
    renamed: original.renamed, sharingFailures: original.shared,
    rawBytes: original.totalBytes, files,
  }
}

export async function inspectRecordedWinSWLoggingEvidence(directory, sourceDirectory) {
  const digest = bytes => createHash('sha256').update(bytes).digest('hex')
  const snapshot = async (base, name) => {
    const bytes = await readFile(path.join(base, name))
    return { name, bytes: bytes.length, sha256: digest(bytes) }
  }
  const readLogIds = bytes => [...bytes.toString('latin1').matchAll(/(?:^|\n)([0-9]{6}):/g)].map(match => Number(match[1]))
  const sizeTime = JSON.parse(await readFile(path.join(directory, 'SizeTime.txt'), 'utf8'))
  const sizeTimeRaw = await readFile(path.join(directory, 'SizeTime', 'Synthetic.out.log'))
  assert.equal(sizeTime.events.length, 36)
  assert.ok(sizeTime.events.every(message => /Failed to roll size time log.*used by another process/.test(message)))
  assert.deepEqual(sizeTime.files, [{ Name: 'Synthetic.out.log', Length: 8320 }])
  assert.equal(sizeTimeRaw.length, 8320)
  assert.deepEqual(readLogIds(sizeTimeRaw), Array.from({ length: 40 }, (_, i) => i))
  const size = JSON.parse(await readFile(path.join(directory, 'Size.txt'), 'utf8'))
  assert.deepEqual(size.events, [])
  const sizeFiles = await Promise.all(size.files.map(file => snapshot(path.join(directory, 'Size'), file.Name)))
  for (let i = 0; i < sizeFiles.length; i++) assert.equal(sizeFiles[i].bytes, size.files[i].Length)
  const sizeIds = (await Promise.all(size.files.map(file => readFile(path.join(directory, 'Size', file.Name)))))
    .flatMap(readLogIds).sort((a, b) => a - b)
  assert.deepEqual(sizeIds, Array.from({ length: 10 }, (_, i) => i + 30))
  assert.equal((await readdir(path.join(directory, 'Size'))).some(name => name.endsWith('.gz')), false)
  const nativeNames = (await readdir(path.join(directory, 'native'))).sort()
  assert.equal(nativeNames.some(name => name.startsWith('external-proof.log')), false)
  const nativeWrapper = await snapshot(path.join(directory, 'native'), 'Synthetic-WinSW-Logging.wrapper.log')
  assert.equal(nativeWrapper.bytes, 768)
  const native = await Promise.all(nativeNames.map(name => snapshot(path.join(directory, 'native'), name)))
  const sources = await Promise.all(['Program.cs', 'LogAppenders.cs', 'log4net-FileAppender.cs']
    .map(name => snapshot(sourceDirectory, name)))
  return {
    schemaVersion: 1, source: 'retained-real-experiments-not-rerun',
    sizeTime: { requested: 40, retained: 40, sharingFailures: sizeTime.events.length,
      file: await snapshot(path.join(directory, 'SizeTime'), 'Synthetic.out.log') },
    size: { requested: 40, retained: 10, recoveredIds: sizeIds, files: sizeFiles },
    native: { externalTargetCreated: false, wrapperBytes: nativeWrapper.bytes, files: native },
    sources, conclusion: 'no-verified-lossless-active-rotation',
    stoppedArchiveEntry: 'withdrawn-path-replacement-race-not-resolved',
  }
}
