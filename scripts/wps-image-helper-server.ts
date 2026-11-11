import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { WpsOriginalRequest } from './wps-image-originals'

export const WPS_HELPER_VERSION = '1.0.0'
type Options = { origins: string[]; read: (request: WpsOriginalRequest) => Promise<unknown[]>; now?: () => number }
const random = () => randomBytes(32).toString('hex')
const escape = (text: string) => text.replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c]!)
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
  const nonces = new Map<string, { origin: string; expires: number }>()
  const tokens = new Map<string, { origin: string; created: number; used: number }>()
  let reading = false
  function send(res: ServerResponse, status: number, value: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(value))
  }
  function page(res: ServerResponse, base: string, origin: string, nonce: string, home = false) {
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    const script = home ? `
      document.querySelector('button').onclick=async()=>{const r=await fetch('/quit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nonce:${JSON.stringify(nonce)}})});if(r.ok)document.body.textContent='图片助手已退出，所有网站授权已失效。';};`
      : `
      document.querySelector('button').onclick=async()=>{const button=document.querySelector('button');button.disabled=true;try{
        if(!window.opener)throw new Error('请从生产数据页面重新点击启用WPS原图');
        const response=await fetch('/grant',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({origin:${JSON.stringify(origin)},nonce:${JSON.stringify(nonce)}})});
        const data=await response.json();if(!response.ok)throw new Error(data.error);
        window.opener.postMessage({type:'aibj-wps-authorized',token:data.token},${JSON.stringify(origin)});
        document.querySelector('p.status').textContent='已授权。请返回生产数据，重新复制WPS单元格后粘贴。';button.remove();
      }catch(error){document.querySelector('p.status').textContent=error.message;button.disabled=false;}};`
    res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AIBJ图片助手</title>
      <style nonce="${nonce}">body{font:16px/1.8 system-ui;max-width:640px;margin:60px auto;padding:24px;color:#153d35}button{background:#087f6b;color:white;border:0;border-radius:6px;padding:12px 24px;font-size:16px;cursor:pointer}code{word-break:break-all}p{margin:20px 0}</style>
      <h1>AIBJ图片助手</h1>${home ? `<p>图片助手正在本机运行。版本 ${WPS_HELPER_VERSION}。</p><p>请在生产数据页面粘贴WPS图片，再点击「启用WPS原图」。仅允许已绑定网站；每个网站仍需单独授权。</p><p>只在粘贴时读取WPS当前复制图片，不读取Excel工作簿，不监视后续剪贴板，不默认开机启动。</p><button>退出助手并撤销全部授权</button>`
        : `<p>请求网站：<code>${escape(origin)}</code></p><p>授权后，该网站可在你粘贴时读取WPS本次复制所引用的图片原文件。不会读取工作簿或任意文件夹。</p><p>授权仅在助手运行期间有效，最长8小时；可在网页撤销，退出助手也会撤销全部授权。</p><button data-nonce="${nonce}">授权此网站</button>`}
      <p class="status"></p><script nonce="${nonce}">${script}</script></html>`)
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
    if (req.method === 'OPTIONS' && origins.has(origin) && ['/images', '/revoke', '/health'].includes(url.pathname)) { res.writeHead(204); res.end(); return }
    if (req.method === 'GET' && url.pathname === '/health') { send(res, 200, { app: 'aibj-wps-images', version: WPS_HELPER_VERSION }); return }
    if (req.method === 'GET' && ['/', '/authorize'].includes(url.pathname)) {
      const site = url.pathname === '/' ? base : url.searchParams.get('origin') ?? ''
      if (site !== base && !origins.has(site)) { send(res, 403, { error: '此网站未绑定图片助手' }); return }
      if (nonces.size >= 100) { send(res, 429, { error: '授权请求过多，请稍后重试' }); return }
      const nonce = random()
      nonces.set(nonce, { origin: site, expires: now() + 120_000 })
      page(res, base, site, nonce, site === base)
      return
    }
    if (req.method !== 'POST') { send(res, 404, { error: '请从生产数据页面使用图片助手' }); return }
    try {
      if (['/grant', '/quit'].includes(url.pathname)) {
        if (origin !== base) { send(res, 403, { error: '请在本机确认页授权' }); return }
        const value = await body(req)
        const nonce = nonces.get(value?.nonce)
        if (!nonce || nonce.expires < now() || nonce.origin !== (url.pathname === '/quit' ? base : value.origin)) { send(res, 403, { error: '授权页面已失效，请重新打开' }); return }
        nonces.delete(value.nonce)
        if (url.pathname === '/quit') {
          tokens.clear()
          send(res, 200, { ok: true })
          server.close()
          return
        }
        if (tokens.size >= 100) { send(res, 429, { error: '授权数量过多，请退出助手后重试' }); return }
        const token = random()
        tokens.set(token, { origin: value.origin, created: now(), used: now() })
        send(res, 200, { token })
        return
      }
      const token = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization ?? '')?.[1] ?? ''
      const grant = tokens.get(token)
      if (!grant || !origins.has(origin) || grant.origin !== origin) { send(res, 401, { error: '请先启用WPS原图，或重新授权图片助手' }); return }
      if (url.pathname === '/revoke') { tokens.delete(token); send(res, 200, { ok: true }); return }
      if (url.pathname !== '/images') { send(res, 404, { error: '请求不存在' }); return }
      if (reading) { send(res, 409, { error: '正在读取上次图片，请稍后重新粘贴' }); return }
      const request = await body(req)
      if (reading) { send(res, 409, { error: '正在读取上次图片，请稍后重新粘贴' }); return }
      reading = true
      grant.used = now()
      try {
        const images = await options.read(request)
        if (tokens.get(token) !== grant || now() - grant.created > 8 * 3600_000 || now() - grant.used > 30 * 60_000) send(res, 401, { error: '图片助手授权已撤销或过期，请重新授权' })
        else send(res, 200, { images })
      }
      catch (error) {
        const message = error instanceof Error && /^(?:WPS|剪贴板|图片|只允许|无法读取)/.test(error.message) ? error.message : 'WPS原图读取失败，请重新复制后重试'
        send(res, 422, { error: message })
      } finally { reading = false }
    } catch { if (!res.headersSent) send(res, 400, { error: '请求内容无效，请重新复制后重试' }) }
  })
  server.requestTimeout = 10_000
  server.headersTimeout = 10_000
  server.maxConnections = 12
  return server
}
