using System;
using System.IO;
using System.Diagnostics;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;

internal static class PocketLauncher {
    static readonly string[] Early = { "runtime", "runtime/profile", "runtime/session", "runtime/crash", "cache", "cache/chromium", "temp", "logs" };
    const string Manifest = "pocket.manifest.json";
    [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr information, uint length);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }
    [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimits {
        public BasicLimits BasicLimitInformation;
        public IoCounters IoInfo;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }
    static IntPtr CreateOwnedJob() {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) throw new IOException("Cannot create application process job.");
        var limits = new ExtendedLimits();
        limits.BasicLimitInformation.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        int size = Marshal.SizeOf(typeof(ExtendedLimits));
        IntPtr data = Marshal.AllocHGlobal(size);
        try {
            Marshal.StructureToPtr(limits, data, false);
            if (!SetInformationJobObject(job, 9, data, (uint)size)) { CloseHandle(job); throw new IOException("Cannot configure application process job."); }
            return job;
        } finally { Marshal.FreeHGlobal(data); }
    }
    [STAThread]
    static int Main() {
        try {
            string location = Path.GetDirectoryName(Application.ExecutablePath);
            string root = FindRoot(location);
            if (root == null) {
                using (var picker = new FolderBrowserDialog()) {
                    picker.Description = "Select the portable workspace containing pocket.manifest.json";
                    picker.ShowNewFolderButton = false;
                    if (picker.ShowDialog() != DialogResult.OK) return 0;
                    root = picker.SelectedPath;
                }
            }
            ValidateRoot(root);
            string drive = Path.GetPathRoot(root);
            if (new DriveInfo(drive).AvailableFreeSpace < 128L * 1024 * 1024) throw new IOException("Insufficient workspace storage.");
            foreach (string entry in Early) CreateSafe(root, entry.Replace('/', Path.DirectorySeparatorChar));
            string probe = Path.Combine(root, ".pocket-probe-" + Guid.NewGuid().ToString("N"));
            using (var stream = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None)) { stream.WriteByte(1); stream.Flush(true); }
            File.Delete(probe);
            string lockPath = Path.Combine(root, "runtime", "launcher.lock");
            if (File.Exists(lockPath)) CheckEntry(lockPath);
            using (var ownedLock = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None)) {
                string runtime = Path.Combine(location, "electron.exe");
                if (!File.Exists(runtime)) throw new IOException("Bundled Electron executable is missing.");
                bool managed = File.Exists(Path.Combine(root, "updates", "installation.json")) || File.Exists(Path.Combine(root, "updates", "installation-recovery.json"));
                if (managed) foreach (string relative in new[] { "runtime/update-bootstrap/profile", "runtime/update-bootstrap/session", "runtime/update-bootstrap/cache", "runtime/update-bootstrap/temp", "runtime/update-bootstrap/crash" }) CreateSafe(root, relative.Replace('/', Path.DirectorySeparatorChar));
                string profilePath = managed ? Path.Combine(root, "runtime", "update-bootstrap", "profile") : Path.Combine(root, "runtime", "profile");
                string cachePath = managed ? Path.Combine(root, "runtime", "update-bootstrap", "cache") : Path.Combine(root, "cache", "chromium");
                string tempPath = managed ? Path.Combine(root, "runtime", "update-bootstrap", "temp") : Path.Combine(root, "temp");
                ProcessStartInfo info = new ProcessStartInfo(runtime);
                info.UseShellExecute = false;
                info.WorkingDirectory = root;
                info.Arguments = "--user-data-dir=" + Quote(profilePath) + " --disk-cache-dir=" + Quote(cachePath) + " --disable-background-networking --disable-http-cache --disable-component-update";
                foreach (string key in new[] { "ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_PATH", "ELECTRON_ENABLE_LOGGING", "ELECTRON_LOG_FILE", "ELECTRON_ENABLE_STACK_DUMPING", "CHROME_LOG_FILE" }) info.EnvironmentVariables.Remove(key);
                foreach (string key in new[] { "POCKET_MANAGED_BOOTSTRAP", "POCKET_MANAGED_CHILD", "POCKET_MANAGED_RUN_ID", "POCKET_MANAGED_SLOT_ID", "POCKET_MANAGED_VERSION" }) info.EnvironmentVariables.Remove(key);
                if (managed) info.EnvironmentVariables["POCKET_MANAGED_BOOTSTRAP"] = "1";
                info.EnvironmentVariables["POCKET_WORKSPACE"] = root;
                foreach (string key in new[] { "TEMP", "TMP", "TMPDIR" }) info.EnvironmentVariables[key] = tempPath;
                foreach (string key in new[] { "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME" }) info.EnvironmentVariables[key] = profilePath;
                info.EnvironmentVariables["XDG_CACHE_HOME"] = cachePath;
                info.EnvironmentVariables["CUDA_CACHE_PATH"] = cachePath;
                IntPtr job = CreateOwnedJob();
                try {
                    using (Process child = Process.Start(info)) {
                        if (!AssignProcessToJobObject(job, child.Handle)) {
                            if (!child.HasExited) child.Kill();
                            throw new IOException("Cannot establish application process ownership.");
                        }
                        child.WaitForExit();
                        return child.ExitCode;
                    }
                } finally { CloseHandle(job); }
            }
        } catch (Exception ex) {
            MessageBox.Show(ex.Message, "Looping AI Pocket — startup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
    static string Quote(string value) { return "\"" + value + "\""; }
    static string FindRoot(string start) {
        for (DirectoryInfo dir = new DirectoryInfo(start); dir != null; dir = dir.Parent)
            if (File.Exists(Path.Combine(dir.FullName, Manifest))) return dir.FullName;
        return null;
    }
    static void CheckEntry(string entry) {
        if ((File.GetAttributes(entry) & FileAttributes.ReparsePoint) != 0) throw new IOException("Workspace link or junction rejected.");
    }
    static void ValidateRoot(string root) {
        for (DirectoryInfo dir = new DirectoryInfo(root); dir != null; dir = dir.Parent) CheckEntry(dir.FullName);
        string file = Path.Combine(root, Manifest);
        CheckEntry(file);
        if (new FileInfo(file).Length > 4096) throw new IOException("Invalid workspace manifest.");
        var manifest = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(file));
        Guid id;
        if (!manifest.ContainsKey("formatVersion") || !Object.Equals(manifest["formatVersion"], 1) || !manifest.ContainsKey("workspaceId") || !Guid.TryParse(Convert.ToString(manifest["workspaceId"]), out id)) throw new IOException("Invalid workspace manifest.");
    }
    static void CreateSafe(string root, string relative) {
        string current = root;
        foreach (string part in relative.Split(Path.DirectorySeparatorChar)) {
            current = Path.Combine(current, part);
            if (Directory.Exists(current) || File.Exists(current)) CheckEntry(current);
            else Directory.CreateDirectory(current);
            if (!Directory.Exists(current)) throw new IOException("Expected directory: " + relative);
        }
    }
}
