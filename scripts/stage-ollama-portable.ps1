param(
  [Parameter(Mandatory=$true)][string]$ArchivePath,
  [Parameter(Mandatory=$true)][string]$WorkspaceRoot
)
$ErrorActionPreference='Stop'
$archive=(Resolve-Path -LiteralPath $ArchivePath).Path
$root=(Resolve-Path -LiteralPath $WorkspaceRoot).Path
$project=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$expected='facd06d85ff7375a14e8f32a0b32295357a8325500090b7768ab3d3b05dbda7d'
if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected){throw 'Official Ollama archive SHA-256 mismatch'}
$marker=Get-Content -Raw -LiteralPath (Join-Path $root 'pocket.manifest.json') | ConvertFrom-Json
if($marker.formatVersion -ne 1 -or ($marker.deploymentProfile -and $marker.deploymentProfile -ne 'personal')){throw 'Personal portable workspace required'}
for($dir=Get-Item -LiteralPath $root;$dir;$dir=$dir.Parent){if($dir.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked workspace path is prohibited'}}
$parent=Join-Path $root 'engines\ollama'
$destination=Join-Path $parent 'win32-x64'
if(Test-Path -LiteralPath $destination){throw 'Ollama runtime destination exists; preserve it and use a fresh workspace'}
foreach($relative in @('engines','engines\ollama')){
  $target=Join-Path $root $relative
  if(-not (Test-Path -LiteralPath $target)){New-Item -ItemType Directory -Path $target | Out-Null}
  if((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Linked runtime directory is prohibited'}
}
$stage=Join-Path $parent ('.ollama-stage-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
$stage=(Resolve-Path -LiteralPath $stage).Path
$prefix=$stage+[IO.Path]::DirectorySeparatorChar
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($archive)
$inventory=[ordered]@{}
$seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$total=[int64]0
try{
  if($zip.Entries.Count -gt 4096){throw 'Archive entry limit exceeded'}
  foreach($entry in $zip.Entries){
    $raw=$entry.FullName
    if($raw.Contains('\') -or $raw.Contains(':') -or $raw.StartsWith('/') -or $raw.Length -gt 260){throw 'Unsafe archive entry'}
    $relative=$raw.TrimEnd('/')
    if(-not $relative -or (($relative -split '/') | Where-Object { -not $_ -or $_ -eq '.' -or $_ -eq '..' -or $_ -match '[<>|"?*\x00-\x1f]|[. ]$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)' })){throw 'Unsafe path component'}
    $attrs=[int64]$entry.ExternalAttributes
    if(($attrs -band 0xF0000000L) -eq 0xA0000000L -or ($attrs -band 0x400L)){throw 'Linked archive entry rejected'}
    if(-not $seen.Add($relative)){throw 'Duplicate archive entry'}
    $target=[IO.Path]::GetFullPath((Join-Path $stage $relative))
    if(-not $target.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Archive escaped staging folder'}
    if($raw.EndsWith('/')){New-Item -ItemType Directory -Path $target -Force | Out-Null;continue}
    $total+=$entry.Length
    if($entry.Length -lt 0 -or $total -gt 16GB){throw 'Archive extracted size exceeds limit'}
    $folder=Split-Path -Parent $target
    if(-not (Test-Path -LiteralPath $folder)){New-Item -ItemType Directory -Path $folder -Force | Out-Null}
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target,$false)
    if((Get-Item -LiteralPath $target).Length -ne $entry.Length){throw 'Extracted file size mismatch'}
    $inventory[$relative]=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
  }
}finally{$zip.Dispose()}
if(-not $inventory.Contains('ollama.exe')){throw 'Official standalone archive has no root ollama.exe'}
if((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected){throw 'Archive changed during extraction'}
if(-not ([IO.Path]::GetFullPath($destination)).StartsWith($root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){throw 'Destination escaped workspace'}
Move-Item -LiteralPath $stage -Destination $destination
# Compile this exact inventory into the application; no mutable workspace manifest can establish runtime trust.
$pinPath=Join-Path $project 'packages\contracts\pinned-ollama.ts'
$pinText=Get-Content -Raw -LiteralPath $pinPath
$json=$inventory | ConvertTo-Json -Depth 3
$replacement='export const PINNED_OLLAMA_FILES:Readonly<Record<string,string>>|null='+$json+';'
$pinText=[regex]::Replace($pinText,'(?s)export const PINNED_OLLAMA_FILES:Readonly<Record<string,string>>\|null=.*?;\s*$',{param($match)$replacement})
Set-Content -LiteralPath $pinPath -Value $pinText -Encoding utf8 -NoNewline
Write-Output ('Official archive verified and extracted: '+$destination)
Write-Output ('Pinned '+$inventory.Count+' runtime files, '+$total+' extracted bytes. Rebuild verified application before launching.')
