using System.Diagnostics;
using System.Runtime.InteropServices;

namespace AudiobookPlayer;

/// <summary>
/// The Audiobookshelf server, started and stopped together with this program, in the same way as its tray program does it.
/// A server that was already running is used but never stopped.
/// </summary>
sealed class Server(Settings cfg)
{
    Process? own;
    nint job;
    public event Action? Stopped;
    public bool IsOwn => own is { HasExited: false };
    static string Full(string p) => Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, p));
    public bool Exists => File.Exists(Full(cfg.ServerProgram));

    public void Start(int port)
    {
        if (IsOwn) return;
        var exe = Full(cfg.ServerProgram);
        var data = Full(cfg.ServerData);
        var info = new ProcessStartInfo(exe) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetDirectoryName(exe)! };
        foreach (var a in new[] { "-p", $"{port}", "--config", Path.Combine(data, "config"), "--metadata", Path.Combine(data, "metadata"), "--source", "windows" }) info.ArgumentList.Add(a);
        var client = Path.Combine(info.WorkingDirectory, "client-react");
        if (Directory.Exists(client)) info.Environment["REACT_CLIENT_PATH"] = client;
        SetConsoleCtrlHandler(0, false); // or the server could inherit that Ctrl+C is ignored, and never stop cleanly
        var p = Process.Start(info)!;
        own = p;
        // Should this program ever crash, Windows closes the server with it.
        job = CreateJobObject(0, null);
        var limit = new Limits { Flags = 0x2000 };
        if (!SetInformationJobObject(job, 9, ref limit, Marshal.SizeOf<Limits>()) || !AssignProcessToJobObject(job, p.Handle)) cfg.Log("The server is not tied to the program.");
        p.EnableRaisingEvents = true;
        p.Exited += (_, _) => { if (own == p) { own = null; cfg.Log($"The server stopped by itself (code {p.ExitCode})."); Stopped?.Invoke(); } };
    }

    /// <summary>
    /// Asks the server to finish (Ctrl+C). It waits for devices that are still connected; asked a second time it stops at once.
    /// Only if it does not react at all, it is ended by force.
    /// </summary>
    public async Task Stop()
    {
        if (own is not { HasExited: false } p) return;
        own = null;
        for (var n = 0; n < 2; n++)
        {
            Ask(p.Id);
            using var limit = new CancellationTokenSource(3000);
            try { await p.WaitForExitAsync(limit.Token); return; } catch (OperationCanceledException) { }
        }
        cfg.Log("The server did not stop when asked and was ended.");
        try { p.Kill(true); } catch { }
    }

    static void Ask(int process)
    {
        FreeConsole();
        if (!AttachConsole(process)) return;
        SetConsoleCtrlHandler(0, true); // this program ignores the Ctrl+C itself
        GenerateConsoleCtrlEvent(0, 0);
        Thread.Sleep(50);
        FreeConsole();
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Limits
    {
        public long ProcessTime, JobTime; public uint Flags; public nuint MinSet, MaxSet; public uint Active; public nuint Affinity; public uint Priority, Scheduling;
        public ulong Io1, Io2, Io3, Io4, Io5, Io6; public nuint ProcessMemory, JobMemory, PeakProcess, PeakJob;
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern nint CreateJobObject(nint a, string? name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(nint job, int kind, ref Limits l, int size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(nint job, nint process);
    [DllImport("kernel32.dll")] static extern bool AttachConsole(int process);
    [DllImport("kernel32.dll")] static extern bool FreeConsole();
    [DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(nint handler, bool add);
    [DllImport("kernel32.dll")] static extern bool GenerateConsoleCtrlEvent(uint e, uint group);
}
