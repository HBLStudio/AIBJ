import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import process from 'node:process'
import { log } from 'node:console'

// Test-only preview: every API is answered locally and Vite's proxy is disabled.
process.env.AIBJ_E2E_MODE = '1'
const root = realpathSync(resolve('.'))
const fixturePath = resolve(root, 'e2e/ui-controls-fixture.tsx').replaceAll('\\', '/')
const server = await createServer({
  configFile: resolve(root, 'web/vite.config.ts'),
  root: resolve(root, 'web'),
  server: { port: 0, strictPort: false },
  plugins: [{
    name: 'ui-controls-preview',
    enforce: 'pre',
    configureServer(vite) {
      vite.middlewares.use('/__ui-controls.html', async (_request, response) => {
        response.setHeader('Content-Type', 'text/html; charset=utf-8')
        response.end(await vite.transformIndexHtml('/__ui-controls.html', `<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/@fs/${fixturePath}"></script></html>`))
      })
      vite.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith('/api/')) return next()
        response.setHeader('Content-Type', 'application/json; charset=utf-8')
        response.setHeader('Cache-Control', 'no-store')
        if (request.method !== 'GET') {
          response.statusCode = 403
          response.end(JSON.stringify({ error: 'fixture_readonly' }))
          return
        }
        const payload = request.url.startsWith('/api/production-workspace/controls-copy')
          ? { id: 'controls-copy', sku: 'COPY-DEMO', orderType: '样品', salesperson: { unionId: 'controls-user' }, payload: {}, productImages: [], cadImages: [], customerLogos: [], dxfFiles: [] }
          : { users: [], periods: [], active: { price: '13' } }
        response.end(JSON.stringify(payload))
      })
    },
  }],
})
await server.listen()
log(`UI states: http://127.0.0.1:${server.httpServer.address().port}/__ui-controls.html?view=states`)
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { void server.close().then(() => process.exit(0)) })
}
