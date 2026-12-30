# Makes app.ico (all sizes Windows asks for) from one picture.
param([string]$From, [string]$To)
Add-Type -AssemblyName System.Drawing
$src = [Drawing.Image]::FromFile($From); $sizes = 16, 20, 24, 32, 40, 48, 64, 128, 256
$png = foreach ($s in $sizes) { $b = New-Object Drawing.Bitmap $s, $s; $g = [Drawing.Graphics]::FromImage($b); $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'; $g.DrawImage($src, 0, 0, $s, $s); $g.Dispose(); $m = New-Object IO.MemoryStream; $b.Save($m, [Drawing.Imaging.ImageFormat]::Png); , $m.ToArray() }
$o = New-Object IO.MemoryStream; $w = New-Object IO.BinaryWriter $o
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count); $at = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) { $d = [byte]($sizes[$i] % 256); $w.Write($d); $w.Write($d); $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$png[$i].Length); $w.Write([uint32]$at); $at += $png[$i].Length }
foreach ($p in $png) { $w.Write([byte[]]$p) }
[IO.File]::WriteAllBytes($To, $o.ToArray())
