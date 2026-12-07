using System;
using System.Diagnostics;
using System.Drawing;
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
                Arguments = "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File \"" + Path.Combine(temporary, "Install-AIBJWpsImageHelper.ps1") + "\" -QuickInstall",
                WorkingDirectory = temporary,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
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
                    string failure = diagnostics.ToString().Trim();
                    if (!Array.Exists(failure.Split('\n'), line => line.TrimEnd('\r') == "AIBJ_SETUP_HANDLED"))
                    {
                        if (failure.Length == 0) failure = "安装程序提前退出。退出编号 " + process.ExitCode;
                        ShowFailure("安装未完成", "请重新打开安装文件重试。", failure);
                    }
                }
                return process.ExitCode;
            }
        }
        catch (Exception error)
        {
            if (!probe) ShowFailure("无法打开安装程序", "请重新下载安装文件后重试。", error.Message);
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

    private static void ShowFailure(string title, string advice, string diagnostics)
    {
        using (var form = NewFailureDialog(title, advice, diagnostics)) form.ShowDialog();
    }

    private static Form NewFailureDialog(string title, string advice, string diagnostics)
    {
        var form = new Form
        {
            Text = "尚达 PCM 图片助手" + title,
            Font = new Font("Microsoft YaHei UI", 10),
            ClientSize = new Size(580, 330),
            AutoScaleMode = AutoScaleMode.Dpi,
            StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false
        };
        var hint = new Label { Text = advice + "\r\n如需协助，复制详情发给维护人员。" };
        hint.SetBounds(20, 18, 540, 58);
        var details = new TextBox { AccessibleName = "失败详情", Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Text = diagnostics };
        details.SetBounds(20, 78, 540, 184);
        var copy = new Button { Text = "复制详情" };
        copy.SetBounds(20, 276, 115, 36);
        copy.Click += delegate
        {
            try
            {
                Clipboard.SetText(details.Text);
                copy.Text = "已复制";
            }
            catch (System.Runtime.InteropServices.ExternalException)
            {
                details.SelectAll();
                details.Focus();
                copy.Text = "请按 Ctrl+C";
            }
        };
        var close = new Button { Text = "关闭", DialogResult = DialogResult.Cancel };
        close.SetBounds(450, 276, 110, 36);
        form.Controls.AddRange(new Control[] { hint, details, copy, close });
        form.CancelButton = close;
        form.ActiveControl = copy;
        return form;
    }
}
