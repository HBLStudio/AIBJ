import { execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdtemp, rm, copyFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import process from 'node:process'

export async function buildWpsHelperSetup(root, zipPath, exePath) {
  const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  const framework = path.dirname(compiler)
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'aibj-setup-build-'))
  try {
    const manifest = path.join(temporary, 'app.manifest')
    const compiled = path.join(temporary, 'ImageHelper-Setup.exe')
    await writeFile(manifest, `<?xml version="1.0" encoding="utf-8"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity version="1.0.0.0" name="AIBJ.ImageHelper.Setup"/>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3"><security><requestedPrivileges>
    <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
  </requestedPrivileges></security></trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1"><application>
    <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
  </application></compatibility>
</assembly>`)
    execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output',
      '/out:' + compiled, '/win32manifest:' + manifest, '/resource:' + zipPath + ',helper.zip',
      '/reference:' + path.join(framework, 'System.IO.Compression.dll'),
      '/reference:' + path.join(framework, 'System.IO.Compression.FileSystem.dll'),
      '/reference:' + path.join(framework, 'System.Drawing.dll'),
      '/reference:' + path.join(framework, 'System.Windows.Forms.dll'),
      path.join(root, 'scripts/windows/WpsImageHelper.Setup.cs')], { timeout: 60_000, windowsHide: true, encoding: 'utf8' })
    const bytes = await readFile(compiled)
    if (bytes.toString('ascii', 0, 2) !== 'MZ' || bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 24 + 68) !== 2) {
      throw new Error('安装文件必须使用Windows图形界面，不能生成控制台程序')
    }
    await copyFile(compiled, exePath)
    return bytes
  } finally {
    if (path.dirname(temporary) === path.resolve(os.tmpdir()) && path.basename(temporary).startsWith('aibj-setup-build-')) {
      await rm(temporary, { recursive: true, force: true })
    }
  }
}
