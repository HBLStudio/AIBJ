import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { WpsOriginalRequest, WpsOriginalImage } from './wps-image-originals'
import { PRODUCTION_IMAGE_MAX_BYTES, WPS_IMAGE_CHUNK_BYTES } from '../shared/production-image-limits'
import { WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'
import { sendWpsHelperPage } from './wps-image-helper-pages'
import type { WpsHelperSettingsStore } from './wps-image-helper-settings'

export { WPS_HELPER_VERSION }

type Options = {
  origins: string[]; read: (request: WpsOriginalRequest, onImage?: (image: WpsOriginalImage) => Promise<void>) => Promise<unknown[]>; now?: () => number
  settings?: WpsHelperSettingsStore
  setStartAtLogin?: (enabled: boolean) => Promise<void>
  onQuit?: () => void
}
const random = () => randomBytes(32).toString('hex')
async function body(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('请使用图片助手的授权页面')
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > 512 * 1024) throw new Error('请求过大，请分批复制')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export function createWpsHelperServer(options: Options) {
  const origins = new Set(options.origins.map(origin => {
    const value = new URL(origin)
    if (value.origin !== origin || value.username || value.password || value.protocol !== 'https:' && !['http://127.0.0.1', 'http://localhost'].includes(value.protocol + '//' + value.hostname)) throw new Error('助手网站配置无效')
    return origin
  }))
  const now = options.now ?? Date.now
  // Legacy embedders retain temporary approval; persistence is supplied explicitly by the entry point.
  const memory = { version: 1 as const, trustedOrigins: [] as string[], startAtLogin: false }
  const settings: WpsHelperSettingsStore = options.settings ?? {
    get: () => ({ ...memory, trustedOrigins: [...memory.trustedOrigins] }),
    setTrusted: (origin, trusted) => { memory.trustedOrigins = [...memory.trustedOrigins.filter(site => site !== origin), ...(trusted ? [origin] : [])] },
    setStartAtLogin: enabled => { memory.startAtLogin = enabled },
  }
  const nonces = new Map<string, { origin: string; expires: number }>()
  const tokens = new Map<string, { origin: string; created: number; used: number }>()
  const revoked = new Set<string>()
  const revisions = new Map<string, number>()
  let writing: Promise<unknown> = Promise.resolve()
  function write<T>(action: () => T | Promise<T>): Promise<T> {
    const result = writing.then(action)
    writing = result.catch(() => {})
    return result
  }
  let reading = false, quitting = false, changingStartup = false
  function send(res: ServerResponse, status: number, value: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(value))
  }
  function issue(res: ServerResponse, origin: string) {
    if (tokens.size >= 100) { send(res, 429, { error: '授权数量过多，请稍后重试或撤销不用的网站' }); return }
    const token = random()
    tokens.set(token, { origin, created: now(), used: now() })
    send(res, 200, { token })
  }
  function revoke(origin: string) {
    // Block immediately, including queued request bodies and reads already awaiting native I/O.
    revoked.add(origin)
    revisions.set(origin, (revisions.get(origin) ?? 0) + 1)
    for (const [key, value] of tokens) if (value.origin === origin) tokens.delete(key)
    for (const [key, value] of nonces) if (value.origin === origin) nonces.delete(key)
    return write(() => settings.setTrusted(origin, false))
  }
  function settingsFailure(res: ServerResponse) {
    send(res, 503, { error: '图片助手设置未能读取或保存，请检查设置文件后重新打开页面重试' })
  }
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const base = `http://127.0.0.1:${req.socket.localPort}`
    if (req.headers.host !== new URL(base).host) { send(res, 403, { error: '助手仅接受本机地址' }); return }
    const origin = req.headers.origin ?? ''
    let url: URL
    try { url = new URL(req.url ?? '/', base) }
    catch { send(res, 400, { error: '请求地址无效' }); return }
    // Cleanup is bounded; no background clipboard activity.
    for (const [key, value] of nonces) if (value.expires < now()) nonces.delete(key)
    for (const [key, value] of tokens) if (now() - value.created > 8 * 3600_000 || now() - value.used > 30 * 60_000) tokens.delete(key)
    if (origin && origin !== base && !origins.has(origin)) { send(res, 403, { error: '此网站未绑定图片助手' }); return }
    if (origins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      res.setHeader('Access-Control-Allow-Private-Network', 'true')
    }
    if (quitting) { send(res, 503, { error: '图片助手正在退出，请在需要时手动打开' }); return }
    if (req.method === 'OPTIONS' && origins.has(origin) && ['/images', '/revoke', '/health', '/session'].includes(url.pathname)) { res.writeHead(204); res.end(); return }
    if (req.method === 'GET' && url.pathname === '/health') { send(res, 200, { app: 'aibj-wps-images', version: WPS_HELPER_VERSION }); return }
    if (req.method === 'GET' && ['/', '/authorize'].includes(url.pathname)) {
      const site = url.pathname === '/' ? base : url.searchParams.get('origin') ?? ''
      if (site !== base && !origins.has(site)) { send(res, 403, { error: '此网站未绑定图片助手' }); return }
      if (nonces.size >= 100) { send(res, 429, { error: '授权请求过多，请稍后重试' }); return }
      const nonce = random()
      try {
        const value = settings.get()
        nonces.set(nonce, { origin: site, expires: now() + 120_000 })
        sendWpsHelperPage(res, { nonce, version: WPS_HELPER_VERSION, origin: site === base ? undefined : site,
          settings: { ...value, trustedOrigins: value.trustedOrigins.filter(item => origins.has(item)) },
          startupAvailable: Boolean(options.setStartAtLogin) })
      } catch { settingsFailure(res) }
      return
    }
    if (req.method !== 'POST') { send(res, 404, { error: '请从生产数据页面使用图片助手' }); return }
    try {
      if (url.pathname === '/session') {
        if (!origins.has(origin)) { send(res, 401, { error: '请先在本机确认网站授权' }); return }
        const value = await body(req)
        if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length) { send(res, 400, { error: '连接请求无效' }); return }
        try {
          if (quitting || revoked.has(origin) || !settings.get().trustedOrigins.includes(origin)) { send(res, 401, { error: '请先在本机确认并记住此网站' }); return }
          issue(res, origin)
        } catch { settingsFailure(res) }
        return
      }
      if (['/grant', '/quit', '/manage/revoke', '/startup'].includes(url.pathname)) {
        if (origin !== base) { send(res, 403, { error: '请在本机确认页授权' }); return }
        const value = await body(req)
        const nonce = nonces.get(value?.nonce)
        if (quitting || !nonce || nonce.expires < now() || nonce.origin !== (url.pathname === '/grant' ? value.origin : base)) { send(res, 403, { error: '授权页面已失效，请重新打开' }); return }
        nonces.delete(value.nonce)
        if (url.pathname === '/quit') {
          try { options.onQuit?.() }
          catch { send(res, 503, { error: '退出状态未能保存，请重试；助手仍在运行' }); return }
          quitting = true
          tokens.clear(); nonces.clear()
          send(res, 200, { ok: true })
          server.close()
          return
        }
        if (url.pathname === '/startup') {
          if (typeof value.enabled !== 'boolean') { send(res, 400, { error: '开机后台启动为必备项' }); return }
          if (!value.enabled) { send(res, 400, { error: '开机后台启动为必备项，不支持关闭；如需停止，请退出本次运行' }); return }
          if (changingStartup) { send(res, 409, { error: '正在更新开机启动，请稍后重试' }); return }
          if (!options.setStartAtLogin) { send(res, 503, { error: '请安装完整图片助手以启用开机后台启动' }); return }
          changingStartup = true
          try {
            await write(async () => {
              await options.setStartAtLogin!(value.enabled)
              settings.setStartAtLogin(value.enabled)
            })
            send(res, 200, { ok: true })
          } catch { send(res, 503, { error: '开机后台启动未能启用，请重新打开管理页检查后重试' }) }
          finally { changingStartup = false }
          return
        }
        if (!origins.has(value.origin)) { send(res, 403, { error: '此网站未绑定图片助手' }); return }
        if (url.pathname === '/manage/revoke') {
          try { await revoke(value.origin); send(res, 200, { ok: true }) } catch { settingsFailure(res) }
          return
        }
        if (value.remember !== undefined && typeof value.remember !== 'boolean') { send(res, 400, { error: '请选择是否记住此网站' }); return }
        const revision = revisions.get(value.origin) ?? 0
        try {
          await write(() => {
            if (quitting || nonce.expires < now() || revision !== (revisions.get(value.origin) ?? 0)) { send(res, 403, { error: '授权页面已失效，请重新打开' }); return }
            if (tokens.size >= 100) { send(res, 429, { error: '授权数量过多，请稍后重试或撤销不用的网站' }); return }
            if (value.remember) settings.setTrusted(value.origin, true)
            revoked.delete(value.origin)
            issue(res, value.origin)
          })
        } catch { settingsFailure(res) }
        return
      }
      const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
      const grant = tokens.get(token)
      if (!grant || !origins.has(origin) || grant.origin !== origin) { send(res, 401, { error: '请先启用WPS原图，或重新授权图片助手' }); return }
      if (url.pathname === '/revoke') {
        try { await revoke(origin); send(res, 200, { ok: true }) } catch { settingsFailure(res) }
        return
      }
      if (url.pathname !== '/images') { send(res, 404, { error: '请求不存在' }); return }
      if (reading) { send(res, 409, { error: '正在读取上次图片，请稍后重新粘贴' }); return }
      const request = await body(req)
      if (tokens.get(token) !== grant || quitting || now() - grant.created > 8 * 3600_000 || now() - grant.used > 30 * 60_000) { send(res, 401, { error: '图片助手授权已撤销或过期，请重新授权' }); return }
      if (reading) { send(res, 409, { error: '正在读取上次图片，请稍后重新粘贴' }); return }
      reading = true
      grant.used = now()
      try {
        if (request.stream === true) {
          const valid = () => !quitting && !res.destroyed && tokens.get(token) === grant && now() - grant.created <= 8 * 3600_000 && now() - grant.used <= 30 * 60_000
          const line = async (value: unknown) => {
            if (!valid()) throw new Error('图片助手授权已撤销或过期，请重新授权')
            if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' })
            if (!res.write(JSON.stringify(value) + '\n')) {
              const closed = new AbortController()
              const abort = () => closed.abort()
              res.once('close', abort)
              try { await once(res, 'drain', { signal: AbortSignal.any([closed.signal, AbortSignal.timeout(30_000)]) }) }
              finally { res.off('close', abort) }
            }
          }
          let total = 0, count = 0
          await options.read(request, async image => {
            total += image.bytes.length
            if (total > PRODUCTION_IMAGE_MAX_BYTES) throw new Error('WPS原图总大小超过1024MB，请分批复制')
            await line({ type: 'image', reference: image.reference, name: image.name, size: image.bytes.length })
            for (let offset = 0; offset < image.bytes.length; offset += WPS_IMAGE_CHUNK_BYTES) {
              await line({ type: 'chunk', offset, base64: image.bytes.subarray(offset, offset + WPS_IMAGE_CHUNK_BYTES).toString('base64') })
            }
            count++
          })
          await line({ type: 'done', count, total })
          res.end()
          return
        }
        const images = await options.read(request)
        // Legacy clients use one JSON string. Large transfers require the stream protocol.
        if (images.reduce((sum: number, image) => sum + String((image as { base64?: string }).base64 ?? '').length, 0) > 24 * 1024 * 1024) throw new Error('WPS原图较多，请更新网页后使用分段读取')
        if (tokens.get(token) !== grant || now() - grant.created > 8 * 3600_000 || now() - grant.used > 30 * 60_000) send(res, 401, { error: '图片助手授权已撤销或过期，请重新授权' })
        else send(res, 200, { images })
      }
      catch (error) {
        const message = error instanceof Error && /^(?:WPS|剪贴板|图片|只允许|无法读取)/.test(error.message) ? error.message : 'WPS原图读取失败，请重新复制后重试'
        if (res.headersSent) res.end(JSON.stringify({ type: 'error', error: message }) + '\n')
        else send(res, 422, { error: message })
      } finally { reading = false }
    } catch { if (!res.headersSent) send(res, 400, { error: '请求内容无效，请重新复制后重试' }) }
  })
  server.requestTimeout = 10_000
  server.headersTimeout = 10_000
  server.maxConnections = 12
  return server
}
