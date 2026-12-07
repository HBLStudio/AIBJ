import assert from 'node:assert/strict'
import test from 'node:test'
import { shouldRequireFollowerWpsHelper } from './followerWpsHelper'

const follower = [{ code: 'order_follower' }]
const desktopUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'

test('desktop followers must run the image helper', () => {
  assert.equal(shouldRequireFollowerWpsHelper(follower, desktopUa, 'Win32', 10), true)
})

test('mobile followers enter without the Windows image helper', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1'
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36'
  assert.equal(shouldRequireFollowerWpsHelper(follower, iphone, 'iPhone', 5), false)
  assert.equal(shouldRequireFollowerWpsHelper(follower, android, 'Linux armv8l', 5), false)
})

test('iPad and other non-follower roles never require the helper', () => {
  assert.equal(shouldRequireFollowerWpsHelper(follower, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', 'MacIntel', 5), false)
  assert.equal(shouldRequireFollowerWpsHelper([{ code: 'sales' }], desktopUa, 'Win32', 10), false)
  assert.equal(shouldRequireFollowerWpsHelper(null, desktopUa, 'Win32', 10), false)
})

