Option Explicit
Dim shell, files, root, command, arg
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
root = files.GetParentFolderName(WScript.ScriptFullName)
command = """" & shell.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\WindowsPowerShell\v1.0\powershell.exe"" -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & root & "\Start-AIBJWpsImageHelper.ps1"""
For Each arg In WScript.Arguments
  If LCase(arg) = "-background" Then command = command & " -Background"
Next
shell.Run command, 0, False
