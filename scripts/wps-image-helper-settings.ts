import { randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export type WpsHelperSettings = { version: 1; trustedOrigins: string[]; startAtLogin: boolean }
export type WpsHelperSettingsStore = {
  get: () => WpsHelperSettings
  setTrusted: (origin: string, trusted: boolean) => void
  setStartAtLogin: (enabled: boolean) => void
}

// Installed versions share one stable settings file, including isolated installations.
export function wpsHelperInstallRoot(directory: string): string | undefined {
  if (path.basename(path.dirname(directory)) !== 'versions') return undefined
  const root = path.dirname(path.dirname(directory))
  try {
    const installed = JSON.parse(readFileSync(path.join(root, 'installation.json'), 'utf8').replace(/^\uFEFF/, ''))
    const current = JSON.parse(readFileSync(path.join(root, 'current.json'), 'utf8').replace(/^\uFEFF/, ''))
    if (installed.app !== 'aibj-wps-images' || path.resolve(installed.installRoot) !== root
      || !/^versions[\\/]\d+\.\d+\.\d+-[a-f0-9]{12}$/.test(current.directory)
      || path.resolve(root, current.directory) !== directory) throw new Error()
    return root
  } catch { throw new Error('图片助手安装记录无效，请重新安装；原设置未更改') }
}

export function createWpsHelperSettingsStore(file: string, origins: string[]): WpsHelperSettingsStore {
  const allowed = new Set(origins)
  function load(): WpsHelperSettings & Record<string, unknown> {
    let text: string
    try { text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '') }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, trustedOrigins: [], startAtLogin: false }
      throw new Error('图片助手设置无法读取，请检查文件权限')
    }
    try {
      if (text.length > 64 * 1024) throw new Error()
      const value = JSON.parse(text)
      if (!value || value.version !== 1 || !Array.isArray(value.trustedOrigins)
        || !value.trustedOrigins.every((site: unknown) => typeof site === 'string') || typeof value.startAtLogin !== 'boolean') throw new Error()
      return { ...value, trustedOrigins: [...new Set<string>(value.trustedOrigins)].filter(site => allowed.has(site)) }
    } catch { throw new Error('图片助手设置无效，请检查或恢复设置文件；原文件未更改') }
  }
  function update(change: (value: WpsHelperSettings) => void) {
    const temporary = `${file}.${randomBytes(12).toString('hex')}.tmp`
    const lock = file + '.lock'
    let lockFd: number | undefined, temporaryFd: number | undefined
    try {
      mkdirSync(path.dirname(file), { recursive: true })
      // Reread under an exclusive settings.json.lock, then replace the file atomically.
      lockFd = openSync(lock, 'wx', 0o600)
      const value = load()
      change(value)
      temporaryFd = openSync(temporary, 'wx', 0o600)
      writeFileSync(temporaryFd, JSON.stringify(value, null, 2) + '\n', 'utf8')
      fsyncSync(temporaryFd)
      closeSync(temporaryFd); temporaryFd = undefined
      renameSync(temporary, file)
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('图片助手设置')) throw error
      throw new Error('图片助手设置未能保存，请检查文件权限或稍后重试')
    } finally {
      if (temporaryFd !== undefined) closeSync(temporaryFd)
      rmSync(temporary, { force: true })
      if (lockFd !== undefined) { closeSync(lockFd); rmSync(lock, { force: true }) }
    }
  }
  return {
    get: () => {
      const { version, trustedOrigins, startAtLogin } = load()
      return { version, trustedOrigins, startAtLogin }
    },
    setTrusted: (origin, trusted) => {
      if (!allowed.has(origin)) throw new Error('此网站未绑定图片助手')
      update(value => { value.trustedOrigins = [...new Set([...value.trustedOrigins.filter(site => site !== origin), ...(trusted ? [origin] : [])])] })
    },
    setStartAtLogin: enabled => {
      if (typeof enabled !== 'boolean') throw new Error('图片助手设置无效')
      if (!enabled) throw new Error('开机后台启动为必备项')
      update(value => { value.startAtLogin = true })
    },
  }
}
