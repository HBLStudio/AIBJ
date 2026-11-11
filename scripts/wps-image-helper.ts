import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { createWpsNativeClipboard } from './wps-native-clipboard'
import { readWpsOriginals } from './wps-image-originals'
import { createWpsHelperServer } from './wps-image-helper-server'
import { WPS_HELPER_ORIGINS } from './wps-image-helper-config'

const directory = path.dirname(fileURLToPath(import.meta.url))
// A distributed bundle uses config.json. Source execution uses the same explicit sites.
let origins = WPS_HELPER_ORIGINS
try {
  const config = JSON.parse(await readFile(path.join(directory, 'config.json'), 'utf8'))
  if (!Array.isArray(config.origins) || !config.origins.length) throw new Error()
  origins = config.origins
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('图片助手配置无效，请重新下载')
}
if (process.platform !== 'win32') throw new Error('此版本图片助手适用于Windows')
const native = createWpsNativeClipboard(path.join(directory, 'windows', 'Read-AIBJWpsClipboard.ps1'))
const server = createWpsHelperServer({
  origins,
  async read(request) {
    return readWpsOriginals(request, await native.snapshot(), { sequence: native.sequence })
  },
})
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? '图片助手端口已占用，请检查是否已启动图片助手。' : '图片助手未能启动，请重试。')
  process.exitCode = 1
})
server.listen(8794, '127.0.0.1', () => { console.log('AIBJ图片助手已启动：http://127.0.0.1:8794；不读取工作簿，不默认开机启动。') })
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close())
