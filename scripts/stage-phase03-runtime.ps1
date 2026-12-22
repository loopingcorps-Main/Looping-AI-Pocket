param([Parameter(Mandatory=$true)][string]$ArchiveDirectory,[Parameter(Mandatory=$true)][string]$Stage)
$ErrorActionPreference='Stop'
$source=(Resolve-Path -LiteralPath $ArchiveDirectory).Path
$stagePath=[IO.Path]::GetFullPath($Stage)
$testRoot=(Resolve-Path 'test-output').Path
if(!$stagePath.StartsWith($testRoot+[IO.Path]::DirectorySeparatorChar)){throw 'Stage in the private project test-output directory'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$tag='b13572'
$spec=@(
    @{Backend='CPU';Directory='engines/llama/win32-x64';Archives=@(@{Name='llama-b13572-bin-win-cpu-x64.zip';SHA='7798987b5d45b2d48709dd3fe905983170529ee2e0838d957a99dbc8600f9529'})},
    @{Backend='CUDA';Directory='engines/llama/win32-x64/cuda';Archives=@(@{Name='llama-b13572-bin-win-cuda-13.5-x64.zip';SHA='d72c7e6a43940beea4623bed1bc9a9e714278561936f93760e90fa3bceb2cdf8'},@{Name='cudart-llama-bin-win-cuda-13.5-x64.zip';SHA='c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba'})},
    @{Backend='Vulkan';Directory='engines/llama/win32-x64/vulkan';Archives=@(@{Name='llama-b13572-bin-win-vulkan-x64.zip';SHA='98efd27b140b6aa50dd4a038df13807d9311424ff43f980f23ec7aa37c47ce9e'})}
)
$inventory=@(foreach($item in $spec){
    if(@($item.Archives|Where-Object {!(Test-Path -LiteralPath (Join-Path $source $_.Name))}).Count){Write-Warning "$($item.Backend) archives not available";continue}
    foreach($archive in $item.Archives){if((Get-FileHash -LiteralPath (Join-Path $source $archive.Name)).Hash.ToLowerInvariant() -ne $archive.SHA){throw "Unverified archive: $($archive.Name)"}}
    $destination=Join-Path $stagePath $item.Directory
    New-Item -ItemType Directory -Path $destination -Force|Out-Null
    $files=[ordered]@{}
    foreach($archive in $item.Archives){
        $zip=[IO.Compression.ZipFile]::OpenRead((Join-Path $source $archive.Name))
        try {foreach($entry in $zip.Entries){
            $name=$entry.FullName
            if($archive.Name.StartsWith('cudart-')){if($name -notmatch '^[A-Za-z0-9_.-]+\.dll$|^[A-Za-z0-9_.-]*LICENSE[A-Za-z0-9_.-]*$'){continue}}
            elseif($name -notmatch '^llama-server\.exe$|^llama-server-impl\.dll$|^llama-common\.dll$|^llama\.dll$|^mtmd\.dll$|^libomp\.dll$|^ggml(?:-base|-cpu(?:-[a-z0-9]+)?|-cuda|-vulkan)?\.dll$|^LICENSE-LLVM-OpenMP$'){continue}
            if($name -match '\.\.|[/\\:]' -or $entry.Length -le 0){throw 'Unexpected archive file'}
            $target=Join-Path $destination $name
            if(Test-Path -LiteralPath $target){$stream=$entry.Open();try{$hash=(Get-FileHash -InputStream $stream).Hash.ToLowerInvariant()}finally{$stream.Dispose()};if((Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant() -ne $hash){throw "Existing stage file differs: $name"}}
            else {[IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target,$false)}
            $files[$name]=(Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant()
        }}finally{$zip.Dispose()}
    }
    if(!$files.Contains('llama-server.exe')){throw 'Missing official server executable'}
    [pscustomobject]@{platform='win32';architecture='x64';backend=$item.Backend;version=$tag;directory=$item.Directory;executable='llama-server.exe';files=$files}
})
$inventory|ConvertTo-Json -Depth 8|Set-Content -LiteralPath (Join-Path $stagePath 'runtime-inventory.json') -Encoding utf8NoBOM
$inventory|ForEach-Object{Write-Output "Staged $($_.backend) — $($_.files.Count) verified files"}
