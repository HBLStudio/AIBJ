import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { writeFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createWpsNativeClipboard } from './wps-native-clipboard'
import { readWpsOriginals } from './wps-image-originals'
import { createWpsHelperServer } from './wps-image-helper-server'
import { WPS_HELPER_ORIGINS } from './wps-image-helper-config'
import { createWpsHelperSettingsStore, wpsHelperInstallRoot } from './wps-image-helper-settings'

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
if (!process.env.LOCALAPPDATA) throw new Error('无法确定当前用户的图片助手设置目录')
const installedRoot = wpsHelperInstallRoot(directory)
const settingsRoot = installedRoot ?? path.join(process.env.LOCALAPPDATA, 'AIBJ', 'WpsImageHelper')
const settings = createWpsHelperSettingsStore(path.join(settingsRoot, 'settings.json'), origins)
const execute = promisify(execFile)
const native = createWpsNativeClipboard(path.join(directory, 'windows', 'Read-AIBJWpsClipboard.ps1'))
const server = createWpsHelperServer({
  origins, settings,
  onQuit: installedRoot ? () => {
    writeFileSync(path.join(installedRoot, 'stop-this-session.json'), JSON.stringify({ requestedAt: new Date().toISOString() }) + '\n', { encoding: 'utf8', mode: 0o600 })
  } : undefined,
  setStartAtLogin: installedRoot ? async enabled => {
    if (!enabled) throw new Error('开机后台启动为必备项')
    await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(installedRoot, 'Set-AIBJWpsImageHelperStartup.ps1'), '-Enabled', '-InstallRoot', installedRoot],
    { windowsHide: true, timeout: 15_000, maxBuffer: 64 * 1024 })
  } : undefined,
  async read(request, onImage) {
    return readWpsOriginals(request, await native.snapshot(), { sequence: native.sequence, onImage })
  },
})
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? '图片助手端口已占用，请检查是否已启动图片助手。' : '图片助手未能启动，请重试。')
  process.exitCode = 1
})
server.listen(8794, '127.0.0.1', () => { console.log('尚达 PCM 图片助手已启动：http://127.0.0.1:8794；仅在粘贴时读取WPS原图，启动设置请在管理页查看。') })
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close())
