param([Parameter(Mandatory=$true)][string]$Candidate, [switch]$UsbTest)
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$candidateRoot = (Resolve-Path -LiteralPath $Candidate).Path
$executable = (Resolve-Path -LiteralPath (Join-Path $candidateRoot 'package/applications/windows-x64/electron.exe')).Path
$launchDirectory = $project
if ($UsbTest) {
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($candidateRoot))
    if ($drive.DriveType -ne 'Removable' -or $drive.DriveFormat -ne 'exFAT' -or (Split-Path $candidateRoot -Leaf) -ne 'Looping-AI-Pocket-Phase01D-Test') { throw 'Use the dedicated approved exFAT USB test root.' }
    $launchDirectory = $candidateRoot
}
$fixture = Join-Path $launchDirectory ('test-output/development-phase01d-' + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $fixture | Out-Null
$workspaceId = [Guid]::NewGuid().ToString()
@{formatVersion=1;workspaceId=$workspaceId;deploymentProfile='personal'} | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $fixture 'pocket.manifest.json') -Encoding utf8NoBOM
$observationDir = Join-Path $fixture 'observations'
New-Item -ItemType Directory -Path $observationDir | Out-Null
# Selected product-specific paths only. The snapshot records metadata, never file contents.
$localHostAppData = Join-Path ([Environment]::GetFolderPath('UserProfile')) 'AppData/Local'
$hostPaths = @(
    (Join-Path $env:APPDATA 'Looping AI Pocket'), (Join-Path $env:APPDATA 'Electron'),
    (Join-Path $localHostAppData 'Looping AI Pocket'), (Join-Path $localHostAppData 'Electron'),
    (Join-Path $localHostAppData 'CrashDumps')
)
function Get-HostSnapshot {
    foreach ($directory in $hostPaths) {
        try {
            $exists = Test-Path -LiteralPath $directory
            $fileList = if ($exists) { @(Get-ChildItem -LiteralPath $directory -File -Recurse -Force -ErrorAction Stop | Sort-Object FullName | ForEach-Object { [pscustomobject]@{ Name=$_.FullName; Length=$_.Length; LastWrite=$_.LastWriteTimeUtc.Ticks } }) } else { @() }
            [pscustomobject]@{Directory=$directory;Exists=$exists;Files=@($fileList);Readable=$true}
        } catch {
            [pscustomobject]@{Directory=$directory;Exists=$null;Files=@();Readable=$false}
        }
    }
}
function Get-OwnedProcesses {
    @(Get-Process -Name electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $executable })
}
$before = @(Get-HostSnapshot)
if ((Get-OwnedProcesses).Count -gt 0) { throw 'Selected candidate already has a running process.' }
$stdout = Join-Path $observationDir 'stdout.log'
$stderr = Join-Path $observationDir 'stderr.log'
$arguments = '--experimental-strip-types "{0}" --test-workspace --candidate "{1}" --fixture "{2}"' -f (Join-Path $project 'scripts/development-launch.mjs'),$candidateRoot,$fixture
$runtime = Start-Process -FilePath (Get-Command node).Source -ArgumentList $arguments -WorkingDirectory $launchDirectory -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
$samples = [Collections.Generic.List[object]]::new()
$windowObserved = $false
$closeAccepted = $false
try {
    for ($i=0; $i -lt 20; $i++) {
        Start-Sleep -Seconds 1
        $owned = @(Get-OwnedProcesses)
        $main = $owned | Where-Object { $_.MainWindowTitle -eq 'Looping AI Pocket' } | Select-Object -First 1
        if ($main) { $windowObserved = $true }
        # netstat returns a table of current endpoints; sample counts are not a packet trace.
        $ownedIds = @($owned | ForEach-Object Id)
        $netstat = @(netstat -ano 2>$null)
        $rows = @($netstat | Where-Object { $_ -match '^\s*(TCP|UDP)\s+.*\s+\d+\s*$' })
        $endpointCount = @($rows | Where-Object { $ownedIds -contains [int]($_.Trim() -split '\s+')[-1] }).Count
        $samples.Add([pscustomobject]@{Utc=(Get-Date).ToUniversalTime().ToString('o');OwnedProcessCount=$owned.Count;Window=$null -ne $main;HostVisibleEndpoints=$rows.Count;OwnedEndpoints=$endpointCount})
        if ($runtime.HasExited -and $owned.Count -eq 0) { break }
    }
    $main = Get-OwnedProcesses | Where-Object { $_.MainWindowTitle -eq 'Looping AI Pocket' } | Select-Object -First 1
    if ($main) { $closeAccepted = $main.CloseMainWindow(); $runtime.WaitForExit(15000) | Out-Null }
} finally {
    $after = @(Get-HostSnapshot)
    $remaining = @(Get-OwnedProcesses)
    $results = foreach ($beforeItem in $before) {
        $afterItem = $after | Where-Object Directory -EQ $beforeItem.Directory | Select-Object -First 1
        $old = @($beforeItem.Files | ForEach-Object { '{0}|{1}|{2}' -f $_.Name,$_.Length,$_.LastWrite })
        $new = @($afterItem.Files | ForEach-Object { '{0}|{1}|{2}' -f $_.Name,$_.Length,$_.LastWrite })
        $changed = if (!$beforeItem.Readable -or !$afterItem.Readable) { $null } else { ($beforeItem.Exists -ne $afterItem.Exists) -or (($old -join "`n") -ne ($new -join "`n")) }
        [pscustomobject]@{Directory=$beforeItem.Directory;ReadableBefore=$beforeItem.Readable;ReadableAfter=$afterItem.Readable;FileCountBefore=$old.Count;FileCountAfter=$new.Count;Changed=$changed}
    }
    $workspaceFiles = @(Get-ChildItem -LiteralPath $fixture -Recurse -File -Force | Where-Object { !$_.FullName.StartsWith($observationDir+[IO.Path]::DirectorySeparatorChar) } | ForEach-Object { [IO.Path]::GetRelativePath($fixture,$_.FullName).Replace('\','/') })
    $report = [ordered]@{Fixture=$fixture;WorkspaceId=$workspaceId;Candidate=$candidateRoot;ObservedNativeWindow=$windowObserved;CloseAccepted=$closeAccepted;RuntimeExited=$runtime.HasExited;ExitCode=if($runtime.HasExited){$runtime.ExitCode}else{$null};RemainingOwnedProcesses=$remaining.Count;Samples=@($samples.ToArray());SelectedHostPaths=@($results);WorkspaceFiles=$workspaceFiles;Limitations='Point-in-time socket samples and selected host directory metadata only; no continuous PID-attributed file or packet trace. Host changes cannot be attributed to Pocket. No host file contents collected.'}
    $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $observationDir 'privacy-summary.json') -Encoding utf8NoBOM
    $report | ConvertTo-Json -Depth 6
    if (!$runtime.HasExited -or $remaining.Count -gt 0) { Write-Warning 'Selected candidate is still running; close its window normally.' }
    if (!$windowObserved -or !$closeAccepted -or !$runtime.HasExited -or $runtime.ExitCode -ne 0 -or $remaining.Count -gt 0) { throw 'Development privacy observation did not complete a successful native launch and shutdown. See the summary.' }
}
