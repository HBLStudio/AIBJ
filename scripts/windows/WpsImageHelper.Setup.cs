using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Windows.Forms;

// A Windows GUI entry point: no console, shell commands, elevation or external download.
internal static class HelperSetup
{
    [STAThread]
    private static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        string temporary = null;
        bool probe = args.Length == 2 && args[0] == "--verify-package";
        try
        {
            if (args.Length != 0 && !probe) throw new InvalidOperationException("请直接双击安装文件。");
            temporary = Path.Combine(Path.GetTempPath(), "AIBJ-Image-Setup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temporary);
            using (Stream embedded = Assembly.GetExecutingAssembly().GetManifestResourceStream("helper.zip"))
            using (ZipArchive archive = new ZipArchive(embedded, ZipArchiveMode.Read))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string destination = Path.GetFullPath(Path.Combine(temporary, entry.FullName));
                    if (!destination.StartsWith(temporary + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
                        || entry.FullName.Contains(":") || (entry.ExternalAttributes >> 16 & 0xF000) == 0xA000)
                        throw new InvalidDataException("安装包内容无效，请重新下载。");
                    Directory.CreateDirectory(Path.GetDirectoryName(destination));
                    if (!entry.FullName.EndsWith("/")) entry.ExtractToFile(destination);
                }
            }
            if (probe)
            {
                // Extract-only diagnostics cannot install, launch or change any user setting.
                File.WriteAllText(args[1], File.ReadAllText(Path.Combine(temporary, "manifest.json")), new UTF8Encoding(false));
                return 0;
            }
            var start = new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments = "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File \"" + Path.Combine(temporary, "Install-AIBJWpsImageHelper.ps1") + "\"",
                WorkingDirectory = temporary,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            using (Process process = new Process { StartInfo = start })
            {
                var diagnostics = new StringBuilder();
                process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) lock (diagnostics) diagnostics.AppendLine(e.Data); };
                process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) lock (diagnostics) diagnostics.AppendLine(e.Data); };
                process.Start();
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();
                process.WaitForExit();
                if (process.ExitCode != 0)
                {
                    string log = Path.Combine(Path.GetTempPath(), "AIBJ-Image-Setup-" + Guid.NewGuid().ToString("N") + ".log");
                    File.WriteAllText(log, diagnostics.ToString(), Encoding.UTF8);
                    if (!diagnostics.ToString().Contains("AIBJ_SETUP_HANDLED"))
                        MessageBox.Show("安装未完成。可重新打开安装文件重试。\n\n如需协助，请将此记录提供给维护人员：\n" + log,
                            "AIBJ图片助手", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
                return process.ExitCode;
            }
        }
        catch (Exception error)
        {
            if (!probe) MessageBox.Show("无法打开安装程序，请重新下载后重试。\n\n" + error.Message,
                "AIBJ图片助手", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
        finally
        {
            // Delete only this invocation's random temporary directory, after validating it.
            if (temporary != null && Path.GetDirectoryName(temporary) == Path.GetTempPath().TrimEnd('\\')
                && Path.GetFileName(temporary).StartsWith("AIBJ-Image-Setup-", StringComparison.Ordinal))
            {
                try { Directory.Delete(temporary, true); } catch { /* No effect on installed files. */ }
            }
        }
    }
}
