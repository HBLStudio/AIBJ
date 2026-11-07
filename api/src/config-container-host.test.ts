import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'

test('native runtime keeps its loopback listener unless explicitly configured', () => {
  assert.equal(loadConfig({ NODE_ENV: 'test' }).API_HOST, '127.0.0.1')
})

test('container runtime accepts an explicitly configured IPv4 wildcard listener', () => {
  assert.equal(loadConfig({ NODE_ENV: 'test', API_HOST: '0.0.0.0' }).API_HOST, '0.0.0.0')
})

test('runtime rejects arbitrary addresses and malformed listener configuration', () => {
  for (const host of ['192.168.2.5', 'localhost', '::', 'http://0.0.0.0']) {
    assert.throws(() => loadConfig({ NODE_ENV: 'test', API_HOST: host }))
  }
})
