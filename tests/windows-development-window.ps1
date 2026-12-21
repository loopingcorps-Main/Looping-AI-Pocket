param(
    [Parameter(Mandatory=$true)][int]$PocketProcessId,
    [Parameter(Mandatory=$true)][string]$Candidate,
    [Parameter(Mandatory=$true)][string]$Fixture,
    [int]$ClickX = -1,
    [int]$ClickY = -1,
    [switch]$SelectNext,
    [Parameter(Mandatory=$true)][string]$Screenshot
)
$ErrorActionPreference='Stop'
$candidateExe=(Resolve-Path -LiteralPath (Join-Path $Candidate 'package/applications/windows-x64/electron.exe')).Path
$process=Get-Process -Id $PocketProcessId
if ($process.Path -ne $candidateExe -or $process.MainWindowTitle -ne 'Looping AI Pocket') { throw 'Process is not the selected Pocket development window.' }
$fixturePath=(Resolve-Path -LiteralPath $Fixture).Path
$testRoot=(Resolve-Path -LiteralPath 'test-output').Path
if (-not $fixturePath.StartsWith($testRoot+[IO.Path]::DirectorySeparatorChar) -or -not (Split-Path $fixturePath -Leaf).StartsWith('development-')) { throw 'Select a disposable development fixture.' }
if ($Screenshot -notmatch '^[a-zA-Z0-9_-]+\.png$') { throw 'Screenshot must be a simple PNG filename.' }
Add-Type -AssemblyName System.Drawing,System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PocketWindowTest {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd,IntPtr hdc,uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd,out RECT rect);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint processId);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
}
'@
$handle=$process.MainWindowHandle
$rect=New-Object PocketWindowTest+RECT
if (-not [PocketWindowTest]::GetWindowRect($handle,[ref]$rect)) { throw 'Cannot read native window bounds.' }
if ($ClickX -ge 0 -and $ClickY -ge 0) {
    if ($ClickX -ge ($rect.Right-$rect.Left) -or $ClickY -ge ($rect.Bottom-$rect.Top)) { throw 'Click is outside Pocket window.' }
    [PocketWindowTest]::SetForegroundWindow($handle)|Out-Null
    Start-Sleep -Milliseconds 200
    if ([PocketWindowTest]::GetForegroundWindow() -ne $handle) { throw 'Pocket window could not become foreground; no click sent.' }
    $point=New-Object PocketWindowTest+POINT
    $point.X=$rect.Left+$ClickX; $point.Y=$rect.Top+$ClickY
    [uint32]$hitProcess=0
    [PocketWindowTest]::GetWindowThreadProcessId([PocketWindowTest]::WindowFromPoint($point),[ref]$hitProcess)|Out-Null
    if ((Get-Process -Id $hitProcess).Path -ne $candidateExe) { throw 'Click target is not Pocket.' }
    $prior=[Windows.Forms.Cursor]::Position
    try {
        [Windows.Forms.Cursor]::Position=New-Object Drawing.Point($point.X,$point.Y)
        [PocketWindowTest]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
        [PocketWindowTest]::mouse_event(4,0,0,0,[UIntPtr]::Zero)
    } finally { [Windows.Forms.Cursor]::Position=$prior }
    if ($SelectNext) {
        Start-Sleep -Milliseconds 150
        [uint32]$focusedProcess=0
        [PocketWindowTest]::GetWindowThreadProcessId([PocketWindowTest]::GetForegroundWindow(),[ref]$focusedProcess)|Out-Null
        if ((Get-Process -Id $focusedProcess).Path -ne $candidateExe) { throw 'Selection focus is not Pocket.' }
        [Windows.Forms.SendKeys]::SendWait('{DOWN}{ENTER}')
    }
    Start-Sleep -Milliseconds 650
}
$process.Refresh()
if ($process.HasExited -or $process.MainWindowHandle -eq [IntPtr]::Zero) { Write-Output 'Development window closed.'; exit }
$bitmap=New-Object Drawing.Bitmap(($rect.Right-$rect.Left),($rect.Bottom-$rect.Top))
$graphics=[Drawing.Graphics]::FromImage($bitmap)
$hdc=$graphics.GetHdc()
try {$success=[PocketWindowTest]::PrintWindow($handle,$hdc,2)} finally {$graphics.ReleaseHdc($hdc);$graphics.Dispose()}
if (-not $success) {$bitmap.Dispose();throw 'Actual window capture failed.'}
$output=Join-Path (Join-Path $fixturePath 'logs') $Screenshot
try {$bitmap.Save($output,[Drawing.Imaging.ImageFormat]::Png)} finally {$bitmap.Dispose()}
Write-Output $output
