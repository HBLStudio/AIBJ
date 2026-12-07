import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { Buffer } from 'node:buffer'
import process from 'node:process'
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import JSZip from 'jszip'
import { buildWpsHelperSetup } from './build-wps-helper-setup.mjs'
/* global fetch, AbortSignal, console */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export async function packageWpsImageHelper(outputDirectory = path.join(root, 'web/public/downloads')) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Windows图片助手须使用Windows x64 Node运行环境打包')
  const nodePath = process.execPath
  const version = execFileSync(nodePath, ['--version'], { encoding: 'utf8' }).trim()
  if (!/^v\d+\.\d+\.\d+$/.test(version)) throw new Error('Node版本无法核对')
  const versionSource = await readFile(path.join(root, 'shared/wps-image-helper-version.ts'), 'utf8')
  const helperVersion = versionSource.match(/export const WPS_HELPER_VERSION = ['"](\d+\.\d+\.\d+)['"]/)?.[1]
  if (!helperVersion) throw new Error('无法核对图片助手服务版本，停止打包')
  const bundled = await build({ entryPoints: [path.join(root, 'scripts/wps-image-helper.ts')], bundle: true, platform: 'node', format: 'esm', target: 'node22', write: false, logLevel: 'silent' })
  const files = new Map()
  files.set('helper.mjs', Buffer.from(bundled.outputFiles[0].contents))
  files.set('node.exe', await readFile(nodePath))
  const sourceDirectory = path.join(root, 'scripts/windows/wps-helper')
  for (const file of (await readdir(sourceDirectory)).sort()) {
    if (!/\.(?:ps1|vbs|txt)$/.test(file)) throw new Error(`图片助手脚本目录包含未声明文件：${file}`)
    const bytes = await readFile(path.join(sourceDirectory, file))
    files.set(file, file.endsWith('.ps1') ? Buffer.concat([Buffer.from([239, 187, 191]), Buffer.from(bytes.toString('utf8').replace(/^\uFEFF/, ''))]) : bytes)
  }
  // Management callbacks run beside the bundled clipboard adapter. Both copies
  // share the same source; -InstallRoot resolves the active version to its root.
  for (const file of ['Set-AIBJWpsImageHelperStartup.ps1', 'WpsImageHelper.Common.ps1']) {
    files.set(`windows/${file}`, files.get(file))
  }
  files.set('windows/Read-AIBJWpsClipboard.ps1', Buffer.concat([Buffer.from([239, 187, 191]), await readFile(path.join(root, 'scripts/windows/Read-AIBJWpsClipboard.ps1'))]))
  // esbuild bundles the same trusted config; do not read deployment secrets.
  const configSource = await readFile(path.join(root, 'scripts/wps-image-helper-config.ts'), 'utf8')
  const origins = [...configSource.matchAll(/'(https?:\/\/[^']+)'/g)].map(match => match[1])
  files.set('config.json', Buffer.from(JSON.stringify({ origins }, null, 2)))
  const manifest = { version: helperVersion, architecture: 'x64', nodeVersion: version, files: [...files].map(([name, bytes]) => ({ path: name, sha256: sha(bytes), size: bytes.length })) }
  const setupSource = await readFile(path.join(root, 'scripts/windows/WpsImageHelper.Setup.cs'))
  const builderSource = await readFile(path.join(root, 'scripts/build-wps-helper-setup.mjs'))
  const inputHash = sha(Buffer.concat([Buffer.from(JSON.stringify(manifest)), setupSource, builderSource]))
  await mkdir(outputDirectory, { recursive: true })
  const zipPath = path.join(outputDirectory, `AIBJ-WPS-Image-Helper-${helperVersion}.zip`)
  const exePath = path.join(outputDirectory, `AIBJ-WPS-Image-Helper-Setup-${helperVersion}.exe`)
  const metadataPath = path.join(outputDirectory, `AIBJ-WPS-Image-Helper-${helperVersion}.json`)
  try {
    const current = JSON.parse(await readFile(metadataPath, 'utf8'))
    if (current.inputHash === inputHash) {
      if (sha(await readFile(zipPath)) === current.sha256 && sha(await readFile(exePath)) === current.installerSha256) return { zipPath, exePath, ...current }
    }
  } catch { /* absent or stale package is rebuilt below */ }
  const licensePath = path.join(root, '.tmp', `node-${version}-LICENSE.txt`)
  let license
  try { license = await readFile(licensePath) }
  catch {
    const response = await fetch(`https://raw.githubusercontent.com/nodejs/node/${version}/LICENSE`, { signal: AbortSignal.timeout(30_000), redirect: 'error' })
    if (!response.ok) throw new Error('无法取得本版本Node许可，停止生成安装包')
    license = Buffer.from(await response.arrayBuffer())
    if (!license.toString().includes('Node.js is licensed for use')) throw new Error('Node许可内容无法核对')
    await mkdir(path.dirname(licensePath), { recursive: true }); await writeFile(licensePath, license)
  }
  files.set('LICENSE-Node.txt', license)
  manifest.files.push({ path: 'LICENSE-Node.txt', sha256: sha(license), size: license.length })
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)))
  const zip = new JSZip()
  for (const [file, bytes] of files) zip.file(file, bytes)
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } })
  await writeFile(zipPath, bytes)
  const installer = await buildWpsHelperSetup(root, zipPath, exePath)
  const metadata = { version: manifest.version, architecture: 'x64', nodeVersion: version, inputHash, sha256: sha(bytes), bytes: bytes.length,
    installerSha256: sha(installer), installerBytes: installer.length, origins }
  await writeFile(metadataPath, JSON.stringify(metadata, null, 2) + '\n')
  return { zipPath, exePath, ...metadata }
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const result = await packageWpsImageHelper()
  console.log(`图片助手安装文件已生成：${result.exePath}（${(result.installerBytes / 1024 / 1024).toFixed(1)} MB）`)
}
