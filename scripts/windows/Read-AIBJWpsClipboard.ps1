param([ValidateSet('Snapshot','Sequence')][string]$Operation = 'Snapshot')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility') -Force
# Read only, only when invoked by an authenticated paste request. No clipboard writes.
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AibjWpsClipboard {
  [DllImport("user32.dll")] public static extern bool OpenClipboard(IntPtr owner);
  [DllImport("user32.dll")] public static extern bool CloseClipboard();
  [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern uint RegisterClipboardFormat(string name);
  [DllImport("user32.dll")] public static extern IntPtr GetClipboardData(uint format);
  [DllImport("kernel32.dll")] static extern IntPtr GlobalLock(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool GlobalUnlock(IntPtr handle);
  [DllImport("kernel32.dll")] static extern UIntPtr GlobalSize(IntPtr handle);
  public static byte[] Read(uint format, int max) {
    IntPtr handle = GetClipboardData(format);
    if (handle == IntPtr.Zero) return null;
    ulong size = GlobalSize(handle).ToUInt64();
    if (size == 0 || size > (ulong)max) throw new Exception("clipboard size");
    IntPtr pointer = GlobalLock(handle);
    if (pointer == IntPtr.Zero) throw new Exception("clipboard lock");
    try {
      byte[] data = new byte[(int)size];
      Marshal.Copy(pointer, data, 0, data.Length);
      return data;
    } finally { GlobalUnlock(handle); }
  }
}
'@
try {
  if ($Operation -eq 'Sequence') {
    @{ sequence = [AibjWpsClipboard]::GetClipboardSequenceNumber() } | ConvertTo-Json -Compress
    exit 0
  }
  if (-not [AibjWpsClipboard]::OpenClipboard([IntPtr]::Zero)) { throw 'clipboard busy' }
  try {
    $sequence = [AibjWpsClipboard]::GetClipboardSequenceNumber()
    $html = [AibjWpsClipboard]::Read([AibjWpsClipboard]::RegisterClipboardFormat('HTML Format'), 1073741824)
    $dib = [AibjWpsClipboard]::Read(8, 67110000)
    if ($null -eq $dib) { $dib = [AibjWpsClipboard]::Read(17, 67110000) }
    if ($null -eq $html -or $null -eq $dib) { throw 'missing clipboard formats' }
    @{ sequence = $sequence; html = [Text.Encoding]::UTF8.GetString($html).TrimEnd([char]0); dib = [Convert]::ToBase64String($dib) } | ConvertTo-Json -Compress
  } finally { [void][AibjWpsClipboard]::CloseClipboard() }
} catch {
  # Do not print native clipboard contents, file paths or exception details.
  @{ error = '无法读取WPS当前复制内容，请回到WPS重新复制后重试' } | ConvertTo-Json -Compress
  exit 1
}
