import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { cleanLogEnvironment } from './test-support/log-process-environment.mjs'

const sink = pathToFileURL(path.resolve('scripts/log-sink.mjs')).href

for (const [first, writer] of [['stdout', 'native'], ['stderr', 'native'], ['stdout', 'async-fd']]) {
  test(`a ${first} failure (${writer}) preserves bytes, callbacks and real pipe backpressure and disables both managed streams`, { timeout: 30000 }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-log-fallback-'))
    const fallback = path.join(directory, 'fallback')
    await writeFile(path.join(directory, 'managed'), 'not a directory')
    await writeFile(fallback, 'not a directory')
    const source = `
import {unlinkSync,mkdirSync,readdirSync} from 'node:fs';
${writer === 'async-fd' ? `const {createWriteStream}=await import('node:fs');
Object.defineProperty(process,'stdout',{value:createWriteStream(null,{fd:1,autoClose:false,highWaterMark:1024})});` : ''}
const raw=process.stdout.write.bind(process.stdout);
let originalResult;
process.stdout.write=function(...args) { originalResult=raw(...args);return originalResult; };
await import(${JSON.stringify(sink)});
const first = process[${JSON.stringify(first)}];
let callbacks = 0;
const write = (stream,chunk,encoding) => new Promise((resolve,reject) => {
  const callback = error => { callbacks++; error ? reject(error) : resolve(); };
  encoding === undefined ? stream.write(chunk,callback) : stream.write(chunk,encoding,callback);
});
await write(first, Buffer.from('first-中\\n'));
unlinkSync(process.env.AIBJ_MANAGED_LOG_DIR);
mkdirSync(process.env.AIBJ_MANAGED_LOG_DIR);
await write(process.stdout, new Uint8Array([0,1,255,10]));
await write(process.stderr,'4e2d0a','hex');
await write(process.stdout,'尾\\n','utf16le');
const payload = new Uint8Array(4*1024*1024).fill(65);
let largeCallback = false;
let drains = 0;
process.stdout.once('drain',()=>drains++);
const result = process.stdout.write(payload, error => {
  if(error) throw error;
  largeCallback = true; callbacks++;
});
process.send({phase:'written',result,originalResult,largeCallback,callbacks});
if(!largeCallback) await new Promise(resolve => { const t=setInterval(()=>{if(largeCallback){clearInterval(t);resolve();}},5); });
process.send({phase:'done',callbacks,drains,files:readdirSync(process.env.AIBJ_MANAGED_LOG_DIR)});
process.disconnect();
`
    const child = spawn(process.execPath, ['--input-type=module', '--eval', source], {
      windowsHide: true,
      env: { ...cleanLogEnvironment(directory), AIBJ_MANAGED_LOG_FALLBACK_DIR: fallback },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    const closed = once(child, 'close')
    const out = [], err = []
    child.stdout.on('data', bytes => out.push(bytes))
    child.stderr.on('data', bytes => err.push(bytes))
    const messages = []
    child.on('message', value => messages.push(value))
    try {
      assert.equal((await closed)[0], 0, Buffer.concat(err).toString())
      const [written, done] = messages
      assert.equal(written.phase, 'written')
      assert.equal(written.result, written.originalResult, 'must return the actual original pipe backpressure')
      // Windows native stdout uses synchronous pipes and can legitimately return
      // true. The async standard-library writer uses the same real fd and must
      // exercise false/drain without faking a write or its return value.
      if (writer === 'async-fd') assert.equal(written.result, false, 'large pipe write must exercise actual backpressure')
      assert.equal(written.largeCallback, false, 'callback must remain owned by the real pipe')
      assert.equal(written.callbacks, 4)
      assert.equal(done.callbacks, 5)
      assert.equal(done.drains, written.result ? 0 : 1)
      assert.deepEqual(done.files, [], 'repairing the directory must not re-enable either managed stream')
      const prefix = first === 'stdout' ? Buffer.from('first-中\n') : Buffer.alloc(0)
      assert.deepEqual(Buffer.concat(out), Buffer.concat([prefix, Buffer.from([0, 1, 255, 10]), Buffer.from('尾\n', 'utf16le'), Buffer.alloc(4 * 1024 * 1024, 65)]))
      const stderr = Buffer.concat(err).toString()
      assert.equal(stderr.split('managed_logging_degraded').length - 1, 1)
      assert.match(stderr, /managed_logging_unbounded/)
      assert.equal(stderr.split('managed_logging_unbounded').length - 1, 1)
      assert.ok(!stderr.includes(directory), 'diagnostic must not expose exception paths')
      assert.match(stderr, /N-\n$/)
    } finally {
      child.stdout.resume()
      await closed
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  })
}

for (const target of ['stdout', 'stderr']) {
  test(`${target} fallback without a callback returns the original pipe write result`, { timeout: 30000 }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-log-fallback-'))
    await writeFile(path.join(directory, 'managed'), 'not a directory')
    const payload = Buffer.from(`${target}:no-callback-fallback\n`)
    const source = `
const stream = process[${JSON.stringify(target)}];
const payload = Buffer.from(${JSON.stringify(payload.toString())});
const raw = stream.write.bind(stream);
let originalResult;
stream.write = function(...args) {
  const result = raw(...args);
  if (Buffer.isBuffer(args[0]) && args[0].equals(payload)) originalResult = result;
  return result;
};
await import(${JSON.stringify(sink)});
const result = stream.write(payload);
if (result === false) await new Promise(resolve => stream.once('drain', resolve));
await new Promise(resolve => setImmediate(resolve));
process.send({result, originalResult});
process.disconnect();
`
    const child = spawn(process.execPath, ['--input-type=module', '--eval', source], {
      windowsHide: true, env: cleanLogEnvironment(directory), stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    const closed = once(child, 'close')
    const out = [], err = []
    child.stdout.on('data', bytes => out.push(bytes))
    child.stderr.on('data', bytes => err.push(bytes))
    const messages = []
    child.on('message', value => messages.push(value))
    try {
      assert.equal((await closed)[0], 0, Buffer.concat(err).toString())
      assert.equal(messages.length, 1)
      assert.equal(messages[0].result, messages[0].originalResult, 'fallback must return the actual original write result')
      const targetBytes = Buffer.concat(target === 'stdout' ? out : err)
      assert.deepEqual(targetBytes.subarray(targetBytes.length - payload.length), payload)
      const diagnostic = Buffer.concat(err).toString()
      assert.equal(diagnostic.split('managed_logging_degraded').length - 1, 1)
      assert.match(diagnostic, /maintenance.*unbounded/)
      assert.ok(!diagnostic.includes(directory), 'diagnostic must not expose exception paths')
    } finally {
      child.stdout.resume()
      await closed
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  })
}

for (const target of ['stdout', 'stderr']) {
  test(`${target} real managed prefix is retained when the first append fails after writing`, { timeout: 30000 }, async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-log-fallback-'))
    const managed = path.join(directory, 'managed')
    const loader = path.join(directory, 'partial-write-loader.mjs')
    const hook = path.join(directory, 'partial-write-hook.mjs')
    await mkdir(managed)
    await writeFile(hook, `
import { appendFileSync } from 'node:fs'
import path from 'node:path'

export function appendManagedLog(directory, name, bytes) {
  const input = Buffer.from(bytes)
  appendFileSync(path.join(directory, name), input.subarray(0, 5))
  throw new Error('test_partial_managed_write')
}
`)
    await writeFile(loader, `
const hookUrl = ${JSON.stringify(pathToFileURL(hook).href)}

export async function resolve(specifier, context, nextResolve) {
  if (specifier === './log-archive.mjs' && context.parentURL?.endsWith('/scripts/log-sink.mjs')) {
    return { url: hookUrl, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
`)
    const payload = Buffer.from(`${target}:first-block\n`)
    const source = `
const stream = process[${JSON.stringify(target)}];
const payload = Buffer.from(${JSON.stringify(payload.toString())});
const raw = stream.write.bind(stream);
let originalResult;
stream.write = function(...args) {
  const result = raw(...args);
  if (Buffer.isBuffer(args[0]) && args[0].equals(payload)) originalResult = result;
  return result;
};
await import(${JSON.stringify(sink)});
const result = stream.write(payload);
if (result === false) await new Promise(resolve => stream.once('drain', resolve));
await new Promise(resolve => setImmediate(resolve));
process.send({result, originalResult});
process.disconnect();
`
    const child = spawn(process.execPath, [
      '--no-warnings', '--experimental-loader', pathToFileURL(loader).href,
      '--input-type=module', '--eval', source,
    ], {
      windowsHide: true, env: cleanLogEnvironment(directory), stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    const closed = once(child, 'close')
    const out = [], err = []
    child.stdout.on('data', bytes => out.push(bytes))
    child.stderr.on('data', bytes => err.push(bytes))
    const messages = []
    child.on('message', value => messages.push(value))
    try {
      assert.equal((await closed)[0], 0, Buffer.concat(err).toString())
      assert.equal(messages.length, 1)
      assert.equal(messages[0].result, messages[0].originalResult, 'partial managed failure must preserve the actual fallback write result')
      const prefix = payload.subarray(0, 5)
      const managedBytes = await readFile(path.join(managed, target === 'stdout' ? 'api.out.log' : 'api.err.log'))
      assert.deepEqual(managedBytes, prefix, 'the test fault must leave the real managed prefix intact')
      const targetBytes = Buffer.concat(target === 'stdout' ? out : err)
      assert.deepEqual(targetBytes.subarray(targetBytes.length - payload.length), payload, 'the first block must fully fall back to the original target')
      assert.equal(targetBytes.lastIndexOf(prefix), targetBytes.length - payload.length, 'the same prefix must be explicitly duplicated in managed and fallback targets')
      const diagnostic = Buffer.concat(err).toString()
      assert.equal(diagnostic.split('managed_logging_degraded').length - 1, 1)
      assert.match(diagnostic, /maintenance.*unbounded/)
      assert.ok(!diagnostic.includes(directory), 'diagnostic must not expose exception paths')
    } finally {
      child.stdout.resume()
      await closed
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  })
}

test('a dead or empty lock is retained and only the first write waits for the bounded lock timeout', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-log-fallback-'))
  const managed = path.join(directory, 'managed')
  await mkdir(managed)
  await writeFile(path.join(managed, '.rotation-lock'), '2147483647')
  const source = `
const before=Date.now();
process.stdout.write('first\\n');
const firstMs=Date.now()-before;
const next=Date.now();
for(let i=0;i<100;i++) process[i%2?'stderr':'stdout'].write('after-'+i+'\\n');
process.send({firstMs,nextMs:Date.now()-next});
process.disconnect();
`
  const child = spawn(process.execPath, ['--import', sink, '--input-type=module', '--eval', source], {
    env: cleanLogEnvironment(directory), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const closed = once(child, 'close')
  const out = [], err = []
  child.stdout.on('data', bytes => out.push(bytes))
  child.stderr.on('data', bytes => err.push(bytes))
  try {
    const result = await Promise.race([once(child, 'message').then(([value]) => value),
      closed.then(([code]) => { throw new Error(`child_exit:${code}`) })])
    assert.ok(result.firstMs >= 9900 && result.firstMs < 20000, JSON.stringify(result))
    assert.ok(result.nextMs < 2000, JSON.stringify(result))
    assert.equal((await closed)[0], 0)
    assert.equal(await readFile(path.join(managed, '.rotation-lock'), 'utf8'), '2147483647')
    assert.deepEqual(await readdir(managed), ['.rotation-lock'])
    assert.equal(Buffer.concat(out).toString(), 'first\n' + Array.from({ length: 50 }, (_, i) => `after-${i * 2}\n`).join(''))
    assert.ok(Buffer.concat(err).toString().endsWith(Array.from({ length: 50 }, (_, i) => `after-${i * 2 + 1}\n`).join('')))
    assert.equal(Buffer.concat(err).toString().split('managed_logging_degraded').length - 1, 1)
  } finally {
    await closed
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('a configured fallback store keeps output bounded when the primary lock is retained', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-log-fallback-'))
  const managed = path.join(directory, 'managed')
  const fallback = path.join(directory, 'managed-fallback')
  await mkdir(managed)
  await writeFile(path.join(managed, '.rotation-lock'), '2147483647')
  const source = `
for(let i=0;i<80;i++) process.stdout.write(\`fallback-\${String(i).padStart(3,'0')}\\n\`);
process.send({done:true});
process.disconnect();
`
  const child = spawn(process.execPath, ['--import', sink, '--input-type=module', '--eval', source], {
    env: { ...cleanLogEnvironment(directory), AIBJ_MANAGED_LOG_FALLBACK_DIR: fallback },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const closed = once(child, 'close')
  const out = [], err = []
  child.stdout.on('data', bytes => out.push(bytes))
  child.stderr.on('data', bytes => err.push(bytes))
  try {
    assert.equal((await closed)[0], 0, Buffer.concat(err).toString())
    assert.equal(Buffer.concat(out).length, 0)
    const diagnostic = Buffer.concat(err).toString()
    assert.equal(diagnostic.split('managed_logging_degraded').length - 1, 1)
    assert.doesNotMatch(diagnostic, /unbounded/)
    assert.match(await readFile(path.join(fallback, 'api.out.log'), 'utf8'), /fallback-079/)
    assert.equal(await readFile(path.join(managed, '.rotation-lock'), 'utf8'), '2147483647')
  } finally {
    child.stdout.resume()
    await closed
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('a partial managed write resumes at the reported byte boundary in the fallback store', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-log-fallback-'))
  const managed = path.join(directory, 'managed')
  const fallback = path.join(directory, 'managed-fallback')
  const loader = path.join(directory, 'partial-fallback-loader.mjs')
  const hook = path.join(directory, 'partial-fallback-hook.mjs')
  await mkdir(managed)
  await mkdir(fallback)
  await writeFile(hook, `
import { appendFileSync } from 'node:fs'
import path from 'node:path'
export function appendManagedLog(directory, name, bytes) {
  const input = Buffer.from(bytes)
  if (directory.endsWith('managed-fallback')) {
    appendFileSync(path.join(directory, name), input)
    return
  }
  appendFileSync(path.join(directory, name), input.subarray(0, 5))
  const error = new Error('test_partial_managed_write')
  error.writtenBytes = 5
  throw error
}
`)
  await writeFile(loader, `
const hookUrl = ${JSON.stringify(pathToFileURL(hook).href)}
export async function resolve(specifier, context, nextResolve) {
  if (specifier === './log-archive.mjs' && context.parentURL?.endsWith('/scripts/log-sink.mjs')) {
    return { url: hookUrl, shortCircuit: true }
  }
  return nextResolve(specifier, context)
}
`)
  const payload = Buffer.from('partial-fallback-中\n')
  const source = `
const payload = Buffer.from(${JSON.stringify(payload.toString())});
const result = process.stdout.write(payload);
if (result === false) await new Promise(resolve => process.stdout.once('drain', resolve));
process.send({done:true});
process.disconnect();
`
  const child = spawn(process.execPath, [
    '--no-warnings', '--experimental-loader', pathToFileURL(loader).href,
    '--import', sink, '--input-type=module', '--eval', source,
  ], {
    windowsHide: true,
    env: { ...cleanLogEnvironment(directory), AIBJ_MANAGED_LOG_FALLBACK_DIR: fallback },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const closed = once(child, 'close')
  const out = [], err = []
  child.stdout.on('data', bytes => out.push(bytes))
  child.stderr.on('data', bytes => err.push(bytes))
  try {
    assert.equal((await closed)[0], 0, Buffer.concat(err).toString())
    assert.equal(Buffer.concat(out).length, 0)
    assert.deepEqual(await readFile(path.join(managed, 'api.out.log')), payload.subarray(0, 5))
    assert.deepEqual(await readFile(path.join(fallback, 'api.out.log')), payload.subarray(5))
    assert.doesNotMatch(Buffer.concat(err).toString(), /unbounded/)
  } finally {
    child.stdout.resume()
    await closed
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
