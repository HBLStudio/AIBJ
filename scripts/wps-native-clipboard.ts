import { execFile } from 'node:child_process'
import path from 'node:path'
import { fingerprintWpsDib } from './wps-dib'
import type { WpsSnapshot } from './wps-image-originals'

export function createWpsNativeClipboard(scriptPath: string) {
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const execute = (operation: 'Snapshot' | 'Sequence') => new Promise<{ html?: string; dib?: string; sequence: number }>((resolve, reject) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Operation', operation],
      // A 16 MP DIB is 64 MiB, or about 86 MiB as base64 plus metadata.
      // Keep a finite bound so a malformed clipboard entry cannot reserve 1.5 GiB.
      { windowsHide: true, timeout: 30_000, maxBuffer: 128 * 1024 * 1024, encoding: 'utf8' }, (error, stdout) => {
        try {
          const result = JSON.parse(stdout.replace(/^\uFEFF/, ''))
          if (error || result.error || !Number.isSafeInteger(result.sequence)) throw new Error()
          resolve(result)
        } catch { reject(new Error('无法读取WPS当前复制内容，请重新复制后重试')) }
      })
  })
  return {
    async snapshot(): Promise<WpsSnapshot> {
      const value = await execute('Snapshot')
      if (!value.dib || !value.html) throw new Error('剪贴板没有WPS图片，请重新复制')
      return { html: value.html, sequence: value.sequence, ...fingerprintWpsDib(Buffer.from(value.dib, 'base64')) }
    },
    async sequence() { return (await execute('Sequence')).sequence },
  }
}
