param([Parameter(Mandatory=$true)][string]$Workspace)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Workspace).Path
if (-not (Test-Path (Join-Path $root 'pocket.manifest.json'))) { throw 'Select a disposable packaged workspace.' }
$launcherPath = Join-Path $root 'applications/windows-x64/Looping AI Pocket.exe'
$output = Join-Path $root 'logs/native-smoke'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Drawing,System.Windows.Forms
function Find-Button($window, [string]$name) {
    $condition = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $name)
    return $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,$condition)
}
function Invoke-Button($window,[string]$name) {
    $button=Find-Button $window $name
    if (-not $button) { throw "Missing UI control: $name" }
    $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    Start-Sleep -Milliseconds 500
}
$launcher=Start-Process -FilePath $launcherPath -PassThru
try {
    $main=$null
    for($i=0;$i -lt 30 -and -not $main;$i++){
        Start-Sleep -Seconds 1
        $main=Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $root 'applications/windows-x64/electron.exe') -and $_.MainWindowTitle -eq 'Looping AI Pocket' } | Select-Object -First 1
    }
    if (-not $main) { throw 'Packaged application did not create a native window.' }
    $window=[System.Windows.Automation.AutomationElement]::FromHandle($main.MainWindowHandle)
    $duplicate=Start-Process -FilePath $launcherPath -PassThru
    try {
        Start-Sleep -Seconds 3
        $windows=@(Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $root 'applications/windows-x64/electron.exe') -and $_.MainWindowTitle -eq 'Looping AI Pocket' })
        if ($windows.Count -ne 1) { throw 'Duplicate launch opened another workspace window.' }
        if (-not $duplicate.HasExited) {
            $duplicate.Refresh()
            if (-not $duplicate.CloseMainWindow()) { throw 'Duplicate launcher failed to exit or display an actionable message.' }
            if (-not $duplicate.WaitForExit(10000)) { throw 'Duplicate launcher did not close.' }
        }
    } finally {
        if (-not $duplicate.HasExited) { Write-Warning 'Close the duplicate launcher message.' }
    }
    if (Find-Button $window 'Continue') {
        1..4 | ForEach-Object { Invoke-Button $window 'Continue' }
        Invoke-Button $window 'Initialise workspace'
        Invoke-Button $window 'Open dashboard'
    }
    foreach($name in @('runtime','engines','models','vault','workspace','config','cache','temp','backups','logs','licences')){
        if (-not (Test-Path (Join-Path $root $name) -PathType Container)) { throw "Missing workspace folder: $name" }
    }
    Invoke-Button $window 'Privacy Centre'
    Invoke-Button $window 'Home'
    New-Item -ItemType Directory -Path $output -Force | Out-Null
    $bounds=$window.Current.BoundingRectangle
    $bitmap=New-Object System.Drawing.Bitmap([int]$bounds.Width,[int]$bounds.Height)
    $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
    try { $graphics.CopyFromScreen([int]$bounds.X,[int]$bounds.Y,0,0,$bitmap.Size); $bitmap.Save((Join-Path $output 'dashboard.png')) }
    finally { $graphics.Dispose(); $bitmap.Dispose() }
    Invoke-Button $window 'Close and prepare to eject'
    if (-not $launcher.WaitForExit(30000)) { throw 'Launcher did not exit within 30 seconds.' }
    $remaining=Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq (Join-Path $root 'applications/windows-x64/electron.exe') }
    if ($remaining) { throw 'Owned Electron processes remain after shutdown.' }
    Write-Output 'PASS: native window, initialization, basic navigation, screenshot and shutdown.'
} finally {
    if (-not $launcher.HasExited) { Write-Warning 'Application still open. Close normally before ejecting.' }
}
