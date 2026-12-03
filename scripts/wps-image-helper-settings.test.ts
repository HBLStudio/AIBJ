import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

const origin = 'https://quote.example'
async function fixture(t: test.TestContext) {
  const { createWpsHelperSettingsStore } = await import('./wps-image-helper-settings')
  const directory = mkdtempSync(path.join(os.tmpdir(), 'wps-settings-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const file = path.join(directory, 'settings.json')
  return { directory, file, store: createWpsHelperSettingsStore(file, [origin]) }
}

test('settings initialization has no disk writes; remembered sites survive a new store', async t => {
  const { file, store } = await fixture(t)
  assert.deepEqual(store.get(), { version: 1, trustedOrigins: [], startAtLogin: false })
  assert.equal(existsSync(file), false)
  store.setTrusted(origin, true)
  const { createWpsHelperSettingsStore } = await import('./wps-image-helper-settings')
  assert.deepEqual(createWpsHelperSettingsStore(file, [origin]).get().trustedOrigins, [origin])
  store.setTrusted(origin, true)
  assert.deepEqual(store.get().trustedOrigins, [origin])
  store.setTrusted(origin, false)
  assert.deepEqual(store.get().trustedOrigins, [])
})

test('atomic settings edits preserve startup, trust and unknown fields from the latest file', async t => {
  const { file, directory, store } = await fixture(t)
  writeFileSync(file, JSON.stringify({ version: 1, trustedOrigins: [], startAtLogin: true, installer: { keep: '保留' } }))
  store.setTrusted(origin, true)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 1, trustedOrigins: [origin], startAtLogin: true, installer: { keep: '保留' } })
  assert.throws(() => store.setStartAtLogin(false), /必备项/)
  assert.deepEqual(store.get(), { version: 1, trustedOrigins: [origin], startAtLogin: true })
  const latest = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...latest, installer: { keep: '新版' } }))
  store.setTrusted(origin, false)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).installer.keep, '新版')
  assert.deepEqual(readdirSync(directory), ['settings.json'])
})

test('only allowlisted exact origins can be trusted and obsolete trust grants no access', async t => {
  const { file, store } = await fixture(t)
  for (const site of ['https://quote.example/', 'https://quote.example.evil', 'http://quote.example', 'null', '*']) {
    assert.throws(() => store.setTrusted(site, true), /网站/)
  }
  writeFileSync(file, JSON.stringify({ version: 1, trustedOrigins: [origin, 'https://old.example'], startAtLogin: false }))
  assert.deepEqual(store.get().trustedOrigins, [origin])
})

test('invalid existing settings fail closed without resetting or overwriting the original', async t => {
  const { file, store } = await fixture(t)
  for (const text of ['{', 'null', '{"version":2,"trustedOrigins":[],"startAtLogin":false}', '{"version":1,"trustedOrigins":"*","startAtLogin":false}', '{"version":1,"trustedOrigins":[],"startAtLogin":"yes"}']) {
    writeFileSync(file, text)
    assert.throws(() => store.get(), /设置/)
    assert.throws(() => store.setTrusted(origin, true), /设置/)
    assert.equal(readFileSync(file, 'utf8'), text)
  }
})

test('busy settings lock prevents lost updates and leaves existing bytes intact', async t => {
  const { file, store } = await fixture(t)
  store.setTrusted(origin, true)
  const original = readFileSync(file, 'utf8')
  writeFileSync(file + '.lock', 'busy')
  assert.throws(() => store.setStartAtLogin(true), /设置/)
  assert.equal(readFileSync(file, 'utf8'), original)
  rmSync(file + '.lock')
  store.setStartAtLogin(true)
  assert.equal(store.get().startAtLogin, true)
})

test('installed bundle uses its stable settings root rather than another user installation', async t => {
  const module = await import('./wps-image-helper-settings')
  const { directory } = await fixture(t)
  const payload = path.join(directory, 'versions', '1.1.0-123456789abc')
  mkdirSync(payload, { recursive: true })
  writeFileSync(path.join(directory, 'installation.json'), JSON.stringify({ app: 'aibj-wps-images', installRoot: directory }))
  writeFileSync(path.join(directory, 'current.json'), JSON.stringify({ version: '1.1.0', directory: path.relative(directory, payload) }))
  assert.equal(typeof module.wpsHelperInstallRoot, 'function')
  assert.equal(module.wpsHelperInstallRoot(payload), directory)
  assert.equal(module.wpsHelperInstallRoot(path.join(directory, 'source')), undefined)
  writeFileSync(path.join(directory, 'installation.json'), JSON.stringify({ app: 'other', installRoot: directory }))
  assert.throws(() => module.wpsHelperInstallRoot(payload), /安装/)
})
