using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace AudiobookPlayer;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        var folder = args.FirstOrDefault(a => a.StartsWith("--folder="))?["--folder=".Length..] ?? AppContext.BaseDirectory;
        var cfg = Settings.Load(Path.GetFullPath(folder));
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(cfg.Folder.ToLowerInvariant())))[..16];
        using var only = new Mutex(true, $@"Local\AudiobookPlayer-{id}", out var first);
        using var show = new EventWaitHandle(false, EventResetMode.AutoReset, $@"Local\AudiobookPlayer-show-{id}");
        if (!first)
        {
            Native.AllowSetForegroundWindow(-1);
            show.Set(); // the program is already open: bring that one to the front
            return;
        }
        ApplicationConfiguration.Initialize();
        var main = new MainForm(cfg);
        ThreadPool.RegisterWaitForSingleObject(show, (_, _) => { if (main.IsHandleCreated) main.BeginInvoke(main.ComeForward); }, null, -1, false);
        Application.Run(main);
        only.ReleaseMutex();
        if (main.OpenAgain) Process.Start(new ProcessStartInfo(Environment.ProcessPath!) { UseShellExecute = false, ArgumentList = { $"--folder={cfg.Folder.TrimEnd('\\')}" } });
    }
}

/// <summary>settings.json beside the program.</summary>
sealed class Settings
{
    public string Url { get; set; } = "http://localhost:13378/audiobookshelf/";
    /// <summary>Started and stopped with the program. Leave empty to only use a server that is already running.</summary>
    public string ServerProgram { get; set; } = @"..\..\Audiobookshelf\audiobookshelf.exe";
    public string ServerData { get; set; } = @"..\..";
    public bool SubtitlesOnTop { get; set; } = true;
    public int[]? Window { get; set; }
    public bool Maximised { get; set; }
    public int[]? Subtitles { get; set; }
    [JsonIgnore] public string Folder { get; private set; } = "";
    static readonly JsonSerializerOptions Json = new() { WriteIndented = true };

    public static Settings Load(string folder)
    {
        Settings? s = null;
        try { s = JsonSerializer.Deserialize<Settings>(File.ReadAllText(Path.Combine(folder, "settings.json"))); } catch { }
        s ??= new Settings();
        if (!Uri.TryCreate(s.Url, UriKind.Absolute, out var u) || u.Scheme is not ("http" or "https")) s.Url = new Settings().Url;
        s.Folder = folder;
        return s;
    }
    public void Save()
    {
        try { File.WriteAllText(Path.Combine(Folder, "settings.json"), JsonSerializer.Serialize(this, Json)); } catch (Exception e) { Log(e.Message); }
    }
    public void Log(string text)
    {
        try { File.AppendAllText(Path.Combine(Folder, "log.txt"), $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {text}{Environment.NewLine}"); } catch { }
    }
    /// <summary>A remembered place, unless that screen is no longer there.</summary>
    public static Rectangle? Visible(int[]? b)
    {
        if (b is not { Length: 4 } || b[2] < 100 || b[3] < 60) return null;
        var r = new Rectangle(b[0], b[1], b[2], b[3]);
        var part = Rectangle.Intersect(Screen.FromRectangle(r).WorkingArea, r);
        return part.Width >= 80 && part.Height >= 40 ? r : null;
    }
}

/// <summary>The window with the player page.</summary>
sealed class MainForm : Form
{
    readonly Settings cfg;
    readonly WebView2 web = new() { Dock = DockStyle.Fill };
    readonly Uri home;
    CoreWebView2Environment? env;
    SubtitleForm? sub;
    readonly Server server;
    bool leaving, offline, again;
    public bool OpenAgain => again;

    static readonly (int Id, Keys Key, string Script, string Name)[] Shortcuts =
    [
        (1, Keys.K, "__absDesktop.play()", "Ctrl+Alt+K"),
        (2, Keys.P, "__absDesktop.subtitles()", "Ctrl+Alt+P"),
        (3, Keys.J, "__absDesktop.jump('ArrowLeft')", "Ctrl+Alt+J"),
        (4, Keys.L, "__absDesktop.jump('ArrowRight')", "Ctrl+Alt+L"),
    ];

    public MainForm(Settings settings)
    {
        cfg = settings;
        home = new Uri(cfg.Url);
        server = new Server(cfg);
        server.Stopped += () => { if (!leaving && IsHandleCreated) BeginInvoke(() => ShowOffline("")); };
        Text = "Audiobook Player";
        BackColor = Color.FromArgb(35, 35, 35);
        MinimumSize = new Size(420, 320);
        try { Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!); } catch { }
        if (Settings.Visible(cfg.Window) is { } r) { StartPosition = FormStartPosition.Manual; Bounds = r; }
        else { StartPosition = FormStartPosition.CenterScreen; Size = LogicalToDeviceUnits(new Size(1280, 820)); }
        if (cfg.Maximised) WindowState = FormWindowState.Maximized;
        web.DefaultBackgroundColor = BackColor;
        Controls.Add(web);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        Native.Dwm(Handle, 20, 1); // dark title bar
        foreach (var s in Shortcuts)
            if (!Native.RegisterHotKey(Handle, s.Id, 0x4003, (uint)s.Key)) cfg.Log($"Shortcut {s.Name} is used by another program.");
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(cfg.Folder, "data"), new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling"));
            await web.EnsureCoreWebView2Async(env);
            var core = web.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsSwipeNavigationEnabled = false;
            core.DocumentTitleChanged += (_, _) => Text = core.DocumentTitle is { Length: > 0 } t && t != "about:blank" ? t : "Audiobook Player";
            core.NavigationStarting += OnNavigation;
            core.NavigationCompleted += (_, a) => { if (!a.IsSuccess && !leaving && !offline && a.WebErrorStatus is CoreWebView2WebErrorStatus.CannotConnect or CoreWebView2WebErrorStatus.ServerUnreachable or CoreWebView2WebErrorStatus.ConnectionReset) BeginInvoke(() => ShowOffline("")); };
            core.NewWindowRequested += OnNewWindow;
            core.WebMessageReceived += OnMessage;
            core.ProcessFailed += (_, a) =>
            {
                cfg.Log($"Browser part stopped: {a.ProcessFailedKind} {a.Reason}");
                if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) BeginInvoke(() => { sub?.End(); web.CoreWebView2?.Reload(); });
            };
            var page = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "desktop.js"));
            await core.AddScriptToExecuteOnDocumentCreatedAsync(cfg.SubtitlesOnTop ? page : page.Replace("{ onTop: true }", "{ onTop: false }"));
            await OpenPlayer();
        }
        catch (Exception x)
        {
            cfg.Log(x.ToString());
            MessageBox.Show(this, $"The player could not start.\n\n{x.Message}", "Audiobook Player", MessageBoxButtons.OK, MessageBoxIcon.Error);
            leaving = true;
            Close();
        }
    }

    /// <summary>Opens the player. Starts the server first if none is running.</summary>
    async Task OpenPlayer()
    {
        using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(3) };
        var until = DateTime.UtcNow.AddSeconds(3);
        var started = false;
        while (!IsDisposed && !leaving)
        {
            // On this PC, Windows knows at once whether the server listens; a refused connection takes seconds.
            if (!home.IsLoopback || Listens(home.Port))
            {
                try
                {
                    using var r = await http.GetAsync(home, HttpCompletionOption.ResponseHeadersRead);
                    if (leaving) return;
                    offline = false;
                    web.CoreWebView2.Navigate(cfg.Url);
                    return;
                }
                catch (Exception x) when (x is HttpRequestException or TaskCanceledException) { }
            }
            else if (!started && cfg.ServerProgram.Length > 0 && server.Exists)
            {
                started = true;
                until = DateTime.UtcNow.AddSeconds(60);
                try { server.Start(home.Port); ShowOffline("Starting Audiobookshelf…"); }
                catch (Exception x) { cfg.Log(x.ToString()); break; }
            }
            if (DateTime.UtcNow > until || (started && !server.IsOwn)) break;
            await Task.Delay(150);
        }
        if (!IsDisposed && !leaving) ShowOffline("");
    }

    static bool Listens(int port) => System.Net.NetworkInformation.IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Any(l => l.Port == port);

    void ShowOffline(string note)
    {
        offline = true;
        sub?.End();
        web.CoreWebView2.NavigateToString("<!doctype html><meta charset=utf-8><title>Audiobook Player</title><style>body{margin:0;height:100vh;display:grid;place-content:center;justify-items:center;gap:14px;background:#232323;color:#fff;font:16px/1.5 system-ui,'Segoe UI',sans-serif;text-align:center}p{margin:0;color:#c5c5ca;max-width:46ch}h1{font-size:22px;margin:0}div{display:flex;gap:10px}button{font:600 15px system-ui;padding:10px 18px;border:0;border-radius:8px;background:#ffe08a;color:#1a1a1d;cursor:pointer}</style>"
            + $"<h1>{(note.Length > 0 ? note : "The Audiobookshelf server is not running")}</h1><p>{(note.Length > 0 ? "The player opens as soon as it answers." : "Your books come from the server on this PC. It starts and stops together with this program.")}</p>"
            + (note.Length > 0 ? "" : $"<div><button onclick=\"chrome.webview.postMessage({{t:'retry'}})\">Start it</button></div>"));
    }

    bool IsPlayer(string? address) => Uri.TryCreate(address, UriKind.Absolute, out var u) && u.Scheme == home.Scheme && u.Authority == home.Authority;

    void OnNavigation(object? s, CoreWebView2NavigationStartingEventArgs e)
    {
        if (IsPlayer(e.Uri)) { sub?.End(); return; } // the page is loaded anew, so its subtitle window has nothing to show
        if (e.Uri.StartsWith("http", StringComparison.OrdinalIgnoreCase)) { e.Cancel = true; OpenOutside(e.Uri); }
    }

    static void OpenOutside(string address)
    {
        if (Uri.TryCreate(address, UriKind.Absolute, out var u) && u.Scheme is "http" or "https")
            try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch { }
    }

    async void OnNewWindow(object? s, CoreWebView2NewWindowRequestedEventArgs e)
    {
        e.Handled = true;
        if (e.Name != "abs-subtitles" || !IsPlayer(web.CoreWebView2.Source)) { OpenOutside(e.Uri); return; }
        var wait = e.GetDeferral();
        SubtitleForm? f = null;
        try
        {
            sub?.End();
            f = new SubtitleForm(cfg, Icon, this);
            f.FormClosed += (_, _) => { if (sub == f) { sub = null; StepBack(); } };
            f.Place(e.WindowFeatures.HasSize ? new Size((int)e.WindowFeatures.Width, (int)e.WindowFeatures.Height) : new Size(820, 130));
            f.Show();
            await f.Prepare(env!);
            e.NewWindow = f.Core;
            sub = f;
        }
        catch (Exception x) { cfg.Log(x.ToString()); f?.End(); }
        finally { wait.Complete(); }
    }

    void OnMessage(object? s, CoreWebView2WebMessageReceivedEventArgs e)
    {
        JsonElement m;
        string? t;
        try { m = JsonDocument.Parse(e.WebMessageAsJson).RootElement; t = m.GetProperty("t").GetString(); } catch { return; }
        if (offline)
        {
            if (t == "retry") _ = OpenPlayer();
            return;
        }
        if (!IsPlayer(e.Source) || sub is not { } f) return;
        // Not inside this event: moving a window by hand has its own message loop.
        BeginInvoke(() =>
        {
            if (f.IsDisposed) return;
            switch (t)
            {
                case "ready": f.ComeForward(); f.FocusPage(); Hide(); break; // the subtitle window takes the place of the player
                case "drag": f.Hand(2); break;
                case "edge": f.Hand(m.GetProperty("e").GetString() switch { "l" => 10, "r" => 11, "t" => 12, "tl" => 13, "tr" => 14, "b" => 15, "bl" => 16, "br" => 17, _ => 0 }); break;
                case "resize": f.SizeTo(m.GetProperty("w").GetDouble(), m.GetProperty("h").GetDouble()); break;
                case "pin": f.Pin(m.GetProperty("on").GetBoolean()); break;
                case "close": f.End(); break;
            }
        });
    }

    /// <summary>Runs a command in the page as if you had clicked there.</summary>
    public async Task Run(string script)
    {
        if (web.CoreWebView2 is not { } core || offline) return;
        try { await core.CallDevToolsProtocolMethodAsync("Runtime.evaluate", JsonSerializer.Serialize(new { expression = $"window.__absDesktop&&{script}", userGesture = true })); } catch { }
    }

    /// <summary>The subtitle window is closed, for whatever reason: the player appears again.</summary>
    void StepBack()
    {
        if (leaving || IsDisposed || Visible) return;
        Show();
        ComeForward();
    }

    public void ComeForward()
    {
        if (leaving) { again = true; return; } // opened again while it was still closing
        if (!Visible && sub is { IsDisposed: false } f) { f.ComeForward(); return; }
        if (WindowState == FormWindowState.Minimized) WindowState = cfg.Maximised ? FormWindowState.Maximized : FormWindowState.Normal;
        Activate();
        Native.SetForegroundWindow(Handle);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x0312) // a shortcut that works in every program
        {
            var id = (int)m.WParam;
            foreach (var s in Shortcuts) if (s.Id == id) _ = Run(s.Script);
        }
        base.WndProc(ref m);
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (WindowState != FormWindowState.Minimized) cfg.Maximised = WindowState == FormWindowState.Maximized;
    }

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (!leaving)
        {
            leaving = true;
            var r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            cfg.Window = [r.X, r.Y, r.Width, r.Height];
            sub?.End();
            cfg.Save();
            if (e.CloseReason == CloseReason.WindowsShutDown) return;
            e.Cancel = true;
            Hide();
            if (web.CoreWebView2 is { } core && !offline)
            {
                // Pause and leave the page the normal way, so that the player can save your place.
                await Run("__absDesktop.pause()");
                await Task.Delay(700);
                var left = new TaskCompletionSource();
                core.NavigationCompleted += (_, _) => left.TrySetResult();
                core.Navigate("about:blank");
                await Task.WhenAny(left.Task, Task.Delay(1500));
            }
            web.Dispose(); // its connections would keep the server waiting
            await server.Stop();
            Close();
        }
    }
}

/// <summary>The subtitle window: no title bar, no border, moved by hand, one click to full screen.</summary>
sealed class SubtitleForm : Form
{
    readonly Settings cfg;
    readonly WebView2 web = new() { Dock = DockStyle.Fill };
    Rectangle before;
    bool full, ending;
    public CoreWebView2 Core => web.CoreWebView2;

    public SubtitleForm(Settings settings, Icon? icon, Form main)
    {
        cfg = settings;
        Text = "Subtitles";
        if (icon != null) Icon = icon;
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.FromArgb(38, 38, 38);
        web.DefaultBackgroundColor = BackColor;
        TopMost = cfg.SubtitlesOnTop;
        Location = Screen.FromControl(main).WorkingArea.Location;
        Controls.Add(web);
    }

    protected override CreateParams CreateParams
    {
        get { var p = base.CreateParams; p.Style |= 0x00040000 | 0x00020000 | 0x00080000; return p; } // can be resized, minimised, has a system menu
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        Native.Dwm(Handle, 34, unchecked((int)0xFFFFFFFE)); // no border line
        Native.Dwm(Handle, 33, 2); // round corners
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x0083 && m.WParam != 0) { m.Result = 0; return; } // the page fills the whole window: no frame
        if (m.Msg == 0x0086) m.LParam = -1; // do not draw a frame when the focus changes
        base.WndProc(ref m);
    }

    double Unit => DeviceDpi / 96.0;

    public void Place(Size css)
    {
        CreateControl();
        _ = Handle;
        var size = new Size((int)Math.Round(css.Width * Unit), (int)Math.Round(css.Height * Unit));
        var area = Screen.FromControl(this).WorkingArea;
        if (Settings.Visible(cfg.Subtitles) is { } r) Bounds = new Rectangle(r.Location, size);
        else Bounds = new Rectangle(area.X + (area.Width - size.Width) / 2, area.Bottom - size.Height - (int)(48 * Unit), size.Width, size.Height);
        Inside();
    }

    /// <summary>Keep the whole window on its screen.</summary>
    void Inside()
    {
        var a = Screen.FromControl(this).WorkingArea;
        var w = Math.Min(Width, a.Width);
        var h = Math.Min(Height, a.Height);
        Bounds = new Rectangle(Math.Clamp(Left, a.Left, a.Right - w), Math.Clamp(Top, a.Top, a.Bottom - h), w, h);
    }

    public async Task Prepare(CoreWebView2Environment env)
    {
        await web.EnsureCoreWebView2Async(env);
        var s = Core.Settings;
        s.AreDefaultContextMenusEnabled = false;
        s.AreBrowserAcceleratorKeysEnabled = false; // F5 would empty this window
        s.IsZoomControlEnabled = false;
        s.IsPinchZoomEnabled = false;
        s.IsStatusBarEnabled = false;
        Core.ContainsFullScreenElementChanged += (_, _) => Full(Core.ContainsFullScreenElement);
        Core.WindowCloseRequested += (_, _) => BeginInvoke(End);
        Core.NewWindowRequested += (_, e) => e.Handled = true;
        await Core.ExecuteScriptAsync("0");
    }

    public void FocusPage() => web.Focus();

    public void ComeForward()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        Native.SetForegroundWindow(Handle);
    }

    void Full(bool on)
    {
        if (on == full) return;
        full = on;
        Native.Dwm(Handle, 33, on ? 1 : 2);
        if (on)
        {
            before = Bounds;
            TopMost = false; // other windows can still come in front with Alt + Tab
            Bounds = Screen.FromControl(this).Bounds;
            BringToFront();
        }
        else
        {
            Bounds = before;
            TopMost = cfg.SubtitlesOnTop;
        }
    }

    /// <summary>Windows moves or resizes the window with the mouse, as with a title bar or border.</summary>
    public void Hand(int part)
    {
        var button = Native.GetSystemMetrics(23) != 0 ? 2 : 1;
        if (part == 0 || full || (Native.GetAsyncKeyState(button) & 0x8000) == 0) return;
        Native.ReleaseCapture();
        Native.SendMessage(Handle, 0x00A1, part, 0);
        Remember();
    }

    public void SizeTo(double w, double h)
    {
        if (full || !(w is > 0 and < 20000) || !(h is > 0 and < 20000)) return;
        // At the lower half of the screen the window grows upwards.
        var a = Screen.FromControl(this).WorkingArea;
        var size = new Size((int)Math.Round(w * Unit), (int)Math.Round(h * Unit));
        var y = Top + Height / 2 > a.Top + a.Height / 2 ? Bottom - size.Height : Top;
        Bounds = new Rectangle(Left, y, size.Width, size.Height);
        Inside();
        Remember();
    }

    public void Pin(bool on)
    {
        cfg.SubtitlesOnTop = on;
        if (!full) TopMost = on;
        cfg.Save();
    }

    void Remember()
    {
        var r = full ? before : WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        cfg.Subtitles = [r.X, r.Y, r.Width, r.Height];
        cfg.Save();
    }

    protected override void OnDpiChanged(DpiChangedEventArgs e) => Bounds = e.SuggestedRectangle;

    /// <summary>Really close. The page has its lines back by then.</summary>
    public void End()
    {
        if (ending || IsDisposed) return;
        ending = true;
        Remember();
        Close();
    }

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (ending || e.CloseReason == CloseReason.WindowsShutDown || web.CoreWebView2 == null) return;
        // Closed from the taskbar or with Alt + F4: first let the page take the subtitles back.
        e.Cancel = true;
        try { await Core.ExecuteScriptAsync("window.close()"); } catch { }
        await Task.Delay(800);
        End();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) web.Dispose();
        base.Dispose(disposing);
    }
}

static class Native
{
    [DllImport("user32.dll")] public static extern bool RegisterHotKey(nint h, int id, uint mod, uint key);
    [DllImport("user32.dll")] public static extern bool ReleaseCapture();
    [DllImport("user32.dll", EntryPoint = "SendMessageW")] public static extern nint SendMessage(nint h, int m, nint w, nint l);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(nint h);
    [DllImport("user32.dll")] public static extern bool AllowSetForegroundWindow(int process);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(nint h, int a, ref int v, int size);
    public static void Dwm(nint h, int a, int v) => DwmSetWindowAttribute(h, a, ref v, 4);
}
