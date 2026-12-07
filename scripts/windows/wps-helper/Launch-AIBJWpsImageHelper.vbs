Option Explicit
Dim shell, files, root, command, arg, openManagement, waitForExit, installed, result
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
root = files.GetParentFolderName(WScript.ScriptFullName)
openManagement = True
waitForExit = False
installed = False
For Each arg In WScript.Arguments
  If LCase(arg) = "-background" Then openManagement = False
  If LCase(arg) = "-wait" Then waitForExit = True
  If LCase(arg) = "-installed" Then installed = True
Next
command = """" & shell.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\WindowsPowerShell\v1.0\powershell.exe"" -NoProfile -STA -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & root & "\Tray-AIBJWpsImageHelper.ps1"""
If openManagement Then command = command & " -OpenManagement"
If installed Then command = command & " -Installed"
result = shell.Run(command, 0, waitForExit)
If waitForExit Then WScript.Quit result
