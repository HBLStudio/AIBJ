import { requestJson } from './apiClient'

const signedOutPath = '/?signedOut=1'
const channelName = 'aibj-auth-sign-out'

export async function signOut() {
  const result = await requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' })
  if (result?.ok !== true) throw new Error('sign-out not confirmed')

  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(channelName)
    channel.postMessage('signed-out')
    channel.close()
  }
  window.location.replace(signedOutPath)
}

export function watchForSignOut() {
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(channelName)
    channel.addEventListener('message', (event) => {
      if (event.data === 'signed-out') window.location.replace(signedOutPath)
    })
  }
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload()
  })
}
