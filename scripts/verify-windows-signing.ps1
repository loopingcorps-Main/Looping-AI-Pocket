param(
    [Parameter(Mandatory=$true)][string]$Candidate,
    [string]$ExpectedPublisherSubject,
    [string]$ExpectedPlanSha256,
    [switch]$Finalize
)
$ErrorActionPreference = 'Stop'
if ($Finalize -and [string]::IsNullOrWhiteSpace($ExpectedPublisherSubject)) { throw 'Finalization requires the exact authorized publisher certificate subject.' }
if ($Finalize -and $ExpectedPlanSha256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Finalization requires the independently recorded unsigned signing-plan SHA-256.' }
$candidateRoot = (Resolve-Path -LiteralPath $Candidate).Path
$packageRoot = Join-Path $candidateRoot 'package'
$planPath = Join-Path $candidateRoot 'SIGNING_PLAN.json'
if ($ExpectedPlanSha256 -and (Get-FileHash -LiteralPath $planPath -Algorithm SHA256).Hash -ne $ExpectedPlanSha256) { throw 'Signing plan differs from the independently recorded hash.' }
$plan = Get-Content -Raw -LiteralPath $planPath | ConvertFrom-Json
if ($plan.schemaVersion -ne 1 -or $plan.profile -ne 'personal') { throw 'Invalid signing plan.' }

function Resolve-PackageFile([string]$relative) {
    $components = $relative.Split('/')
    if ($components.Count -eq 0 -or ($components | Where-Object { $_ -eq '' -or $_ -eq '.' -or $_ -eq '..' -or $_ -match '[\\:\x00-\x1f]' -or $_ -match '[. ]$' })) {
        throw "Unsafe package path: $relative"
    }
    if ($relative -notmatch '^(applications/windows-x64/|licences/|START HERE\.md$)') { throw "Unexpected file: $relative" }
    $current = $packageRoot
    foreach ($component in $components) {
        $current = Join-Path $current $component
        $item = Get-Item -Force -LiteralPath $current
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Link rejected: $relative" }
    }
    if (-not (Test-Path -LiteralPath $current -PathType Leaf)) { throw "Missing file: $relative" }
    return $current
}

$expectedNames = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$verification = @(
    foreach ($entry in $plan.files) {
        if (-not $expectedNames.Add([string]$entry.relative)) { throw "Duplicate signing-plan file: $($entry.relative)" }
        if ($entry.sha256 -notmatch '^[a-f0-9]{64}$') { throw 'Invalid plan hash.' }
        $file = Resolve-PackageFile $entry.relative
        $hash = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
        $isPE = $entry.relative -match '\.(exe|dll)$'
        if ($entry.action -eq 'sign') {
            if (-not $isPE) { throw "Non-PE sign action: $($entry.relative)" }
            $signature = Get-AuthenticodeSignature -LiteralPath $file
            $subject = $signature.SignerCertificate.Subject
            $signed = $signature.Status -eq 'Valid' -and $signature.SignatureType -eq 'Authenticode' -and $null -ne $signature.TimeStamperCertificate
            $publisherMatches = -not [string]::IsNullOrWhiteSpace($ExpectedPublisherSubject) -and $subject -ceq $ExpectedPublisherSubject
            $status = if ($signed -and $publisherMatches) { 'PASS' } elseif ($signed) { 'PUBLISHER UNCONFIRMED' } else { 'BLOCKED' }
            [pscustomobject]@{Relative=$entry.relative; Action=$entry.action; Status=$status; Signature=[string]$signature.Status; Publisher=$subject; Hash=$hash}
        } elseif ($entry.action -eq 'preserve-upstream-signature') {
            if (-not $isPE -or $hash -ne $entry.sha256) { throw "Upstream signed file changed: $($entry.relative)" }
            $signature = Get-AuthenticodeSignature -LiteralPath $file
            $status = if ($signature.Status -eq 'Valid' -and $null -ne $signature.TimeStamperCertificate) { 'PASS' } else { 'FAIL' }
            [pscustomobject]@{Relative=$entry.relative; Action=$entry.action; Status=$status; Signature=[string]$signature.Status; Publisher=$signature.SignerCertificate.Subject; Hash=$hash}
        } elseif ($entry.action -eq 'preserve') {
            if ($isPE -or $hash -ne $entry.sha256) { throw "Preserved file changed: $($entry.relative)" }
            [pscustomobject]@{Relative=$entry.relative; Action=$entry.action; Status='PASS'; Signature=''; Publisher=''; Hash=$hash}
        } else { throw "Unknown signing-plan action: $($entry.action)" }
    }
)
# Permit only the generated manifest and checksum file at the package root.
foreach ($entry in Get-ChildItem -Force -Recurse -LiteralPath $packageRoot) {
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Unexpected package link: $($entry.FullName)" }
    if ($entry.PSIsContainer) { continue }
    $relative = [IO.Path]::GetRelativePath($packageRoot,$entry.FullName).Replace('\','/')
    if ($relative -notin @('pocket.manifest.json','SHA256SUMS.txt') -and -not $expectedNames.Contains($relative)) {
        throw "Unexpected package content: $relative"
    }
}
$archiveScript = Join-Path $PSScriptRoot 'check-signing-archive.mjs'
& node $archiveScript $candidateRoot
if ($LASTEXITCODE -ne 0) { throw 'Archive integrity check failed.' }
$verification | Where-Object { $_.Action -ne 'preserve' } | Format-Table Relative,Status,Signature,Publisher -AutoSize
$blocking = @($verification | Where-Object { $_.Status -ne 'PASS' })
Write-Output ('Release signing gate: '+ $(if ($blocking.Count -eq 0) {'AUTHENTICODE VERIFIED; NATIVE ACCEPTANCE REQUIRED'} else {"BLOCKED ($($blocking.Count) file(s))"}))
if ($Finalize) {
    if ($blocking.Count -gt 0) { throw 'Refusing finalization before publisher verification succeeds.' }
    $checksums = @($verification | Sort-Object Relative | ForEach-Object { $_.Hash+'  '+$_.Relative })
    [IO.File]::WriteAllLines((Join-Path $packageRoot 'SHA256SUMS.txt'),$checksums,[Text.UTF8Encoding]::new($false))
    $verification | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8 -LiteralPath (Join-Path $candidateRoot 'SIGNATURE_VERIFICATION.json')
    Write-Output 'Checksum manifest refreshed. This is not proof of Smart App Control acceptance.'
}
if ($blocking.Count -gt 0) { exit 2 }
