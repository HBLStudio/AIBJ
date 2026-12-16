import type { Connect, Plugin } from 'vite'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function xlsxDownloadHeaders(): Plugin {
  const apply: Connect.NextHandleFunction = (req, res, next) => {
    const raw = req.url?.split('?')[0] ?? ''
    let path = raw
    try { path = decodeURIComponent(raw) } catch { /* keep the raw path */ }
    if (path.toLowerCase().endsWith('.xlsx')) {
      res.setHeader('Content-Disposition', 'attachment')
      res.setHeader('X-Content-Type-Options', 'nosniff')
    }
    next()
  }
  return {
    name: 'xlsx-download-headers',
    configureServer(server) { server.middlewares.use(apply) },
    configurePreviewServer(server) { server.middlewares.use(apply) },
  }
}

function e2eApiGuard(): Plugin {
  return {
    name: 'e2e-api-guard',
    enforce: 'pre',
    configureServer(server) {
      const retiredPreview = server.config.plugins.some((plugin) => plugin.name === 'local-read-only-samples')
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0] ?? ''
        if (retiredPreview) {
          const pages = ['/quotes', '/production-orders', '/labor-fee', '/supplier-contracts', '/settings']
          const page = pages.includes(path) ? path : '/quotes'
          res.setHeader('Cache-Control', 'no-store')
          if (path === '/api' || path.startsWith('/api/') || (req.method !== 'GET' && req.method !== 'HEAD')) {
            res.writeHead(410, { 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ error: 'preview_retired' }))
            return
          }
          if (path === '/' || pages.includes(path) || req.headers['sec-fetch-mode'] === 'navigate') {
            res.writeHead(302, { Location: `http://127.0.0.1:5174${page}`, 'Referrer-Policy': 'no-referrer' })
            res.end()
            return
          }
        }
        if (path !== '/api' && !path.startsWith('/api/')) return next()
        if (req.method === 'GET' && path === '/api/auth/me') {
          res.statusCode = 401
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ error: 'unauthenticated' }))
          return
        }
        if (req.method === 'GET' && path === '/api/auth/config') {
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ configured: true }))
          return
        }
        if (req.method === 'POST' && path === '/api/auth/logout') {
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/json; charset=utf-8')
          res.setHeader('Cache-Control', 'no-store')
          res.end(JSON.stringify({ ok: true }))
          return
        }
        res.statusCode = 503
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(JSON.stringify({ error: 'e2e_api_unmocked' }))
      })
    },
  }
}

const e2eMode = process.env.AIBJ_E2E_MODE === '1'

export default defineConfig({
  plugins: [xlsxDownloadHeaders(), ...(e2eMode ? [e2eApiGuard()] : []), react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: Number.parseInt(process.env.WEB_PORT || '5174', 10) || 5174,
    strictPort: true,
    allowedHosts: ['mongo.u622068.nyat.app'],
    proxy: e2eMode ? undefined : {
      '/api': {
        target: `http://127.0.0.1:${process.env.AIBJ_DEV_API_PORT || '8793'}`,
        changeOrigin: true,
      },
    },
  },
})
