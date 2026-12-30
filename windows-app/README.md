# Audiobook Player for Windows

Shows the web player in its own window, using the WebView2 runtime that is part of Windows 11.

![The player window](../docs/images/windows-player.png)

- The subtitle window has no title bar, can stay on top of other windows and goes full screen without a border.
- The player window is hidden while the subtitle window is open, and comes back when it closes.
- The Audiobookshelf server on the same PC starts and stops together with the program. A server that is already running is used and left running.

| Shortcut (works in every program) | |
| --- | --- |
| Ctrl + Alt + K | Play or pause |
| Ctrl + Alt + J / L | Jump back / forward |
| Ctrl + Alt + P | Open or close the subtitle window |

## Build

Needs the [.NET SDK](https://dotnet.microsoft.com/download) 9 or newer.

```powershell
.\build.ps1
```

The program is then in `app\AudiobookPlayer.exe`.

## Settings

The program writes `settings.json` beside itself when it closes.

| Key | Meaning | Default |
| --- | --- | --- |
| `Url` | Address of the player | `http://localhost:13378/audiobookshelf/` |
| `ServerProgram` | `audiobookshelf.exe`, relative to the program or a full path. Empty: never start a server | `..\..\Audiobookshelf\audiobookshelf.exe` |
| `ServerData` | Folder that holds `config` and `metadata` | `..\..` |
