import { dirname, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
process.env.AIBJ_E2E_MODE = '1'
process.env.WEB_PORT = process.env.E2E_WEB_PORT || '5175'

const server = await createServer({
  configFile: resolve(repositoryRoot, 'web/vite.config.ts'),
  root: resolve(repositoryRoot, 'web'),
})

await server.listen()
server.printUrls()

let closing = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (closing) return
    closing = true
    void server.close().then(() => process.exit(0))
  })
}
