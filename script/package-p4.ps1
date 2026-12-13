# PowerShell 7, after building the native service and exporting both Godot clients.
param(
    [string]$Build = "$PSScriptRoot/../build/p4",
    [string]$Llvm = "$PSScriptRoot/../build/p1-tools/llvm-mingw-20261202-ucrt-x86_64",
    [switch]$Check
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path "$PSScriptRoot/..").Path
$dir = "$root/reports/P4"
$server = 'Overheat-P4-Server-Windows.zip'
$header = Get-Content "$Build/full/pack_version.hpp" -Raw
if ($header -notmatch '[0-9a-f]{64}') { throw 'Missing rules hash' }
$hash = $Matches[0]
$exe = "$Build/overheat_online.exe"
if (!$Check) {
    $license = "$Build/json-LICENSE.txt"
    $local = "$root/build/p4-deps/json-LICENSE.txt"
    if (Test-Path -LiteralPath $local) {
        Copy-Item -LiteralPath $local -Destination $license
    } elseif (!(Test-Path -LiteralPath $license)) {
        Invoke-WebRequest 'https://raw.githubusercontent.com/nlohmann/json/v3.12.0/LICENSE.MIT' -OutFile $license
    }
    if ((Get-FileHash $license).Hash -ne '46A65CFFD1EA955132D95A8DD921640714A8D6B537D2E4E482D31145AE95B603') {
        throw 'Wrong nlohmann/json license digest'
    }
    $cmd = "$Build/Start-Local.cmd"
    @('@echo off','"%~dp0overheat_online.exe" --local','if errorlevel 1 pause') | Set-Content $cmd -Encoding ascii
    $files = @($exe, $cmd, "$root/native/online/README.md", "$root/LICENSE", $license,
        "$Build/WebSocketPP-LICENSE.txt", "$Build/Asio-LICENSE.txt", "$Build/lua/Lua-LICENSE.txt",
        "$Llvm/LICENSE.TXT", "$Llvm/x86_64-w64-mingw32/share/mingw32/COPYING.MinGW-w64-runtime.txt")
    Compress-Archive -LiteralPath $files -DestinationPath "$dir/$server" -Force
}
$targets = [ordered]@{
    'Overheat-P4-Windows.zip' = @('liboverheat.dll')
    'Overheat-P4-Android.apk' = @('lib/arm64-v8a/liboverheat.so','lib/x86_64/liboverheat.so')
}
$targets[$server] = @('overheat_online.exe')
$binaryHash = (Get-FileHash $exe).Hash.ToLowerInvariant()
$packages = foreach ($filename in $targets.Keys) {
    $zip = [IO.Compression.ZipFile]::OpenRead("$dir/$filename")
    try {
        foreach ($name in $targets[$filename]) {
            $entry = $zip.GetEntry($name)
            if (!$entry) { throw "Missing $name" }
            $reader = [IO.StreamReader]::new($entry.Open(),[Text.Encoding]::ASCII)
            try { $bytes = $reader.ReadToEnd() } finally { $reader.Dispose() }
            if (!$bytes.Contains($hash) -or $bytes.Contains('@native/full/probe.lua')) {
                throw "Wrong rules or test fixtures found in $name"
            }
        }
        if ($filename -eq $server) {
            $stream = $zip.GetEntry('overheat_online.exe').Open()
            try { $digest = (Get-FileHash -InputStream $stream).Hash }
            finally { $stream.Dispose() }
            if ($digest -ne $binaryHash -or !$zip.GetEntry('Start-Local.cmd') -or
                ($zip.Entries.FullName -match '\.json$')) { throw 'Unexpected service package contents' }
        }
    } finally { $zip.Dispose() }
    [ordered]@{file=$filename;sha256=(Get-FileHash "$dir/$filename").Hash.ToLowerInvariant()
        bytes=(Get-Item "$dir/$filename").Length}
}
$runs = foreach ($i in 1..3) {
    $file = "verification/100-$i.json"
    if (!(Test-Path "$dir/$file")) { continue }
    $perf = Get-Content "$dir/$file" -Raw | ConvertFrom-Json
    if ($perf.pack -ne $hash -or $perf.binarySha256 -ne $binaryHash -or
        $perf.clients -ne 100 -or $perf.completed -ne 50 -or $perf.errors.Count) {
        throw "Re-run the 100-client benchmark for this server binary ($file)"
    }
    [ordered]@{file=$file;queueToViewP95Ms=$perf.latencyMs.queueToView.p95
        mulliganP95Ms=$perf.latencyMs.mulliganToBothViews.p95;peakMiB=$perf.serverMemory.allAtMain.peakRssMiB}
}
$data = [ordered]@{schema=1;version='0.4.0';build='local online test';pack=$hash;packages=$packages
    serverSha256=$binaryHash;loopback100=@($runs)}
$manifest = $data | ConvertTo-Json -Depth 6
$sums = ($packages | ForEach-Object { $_.sha256 + '  ' + $_.file }) -join [Environment]::NewLine
if ($Check) {
    if ((Get-Content "$dir/manifest.json" -Raw).TrimEnd() -cne $manifest.TrimEnd() -or
        (Get-Content "$dir/SHA256SUMS.txt" -Raw).TrimEnd() -cne $sums.TrimEnd()) { throw 'Release files changed' }
} else {
    $manifest | Set-Content "$dir/manifest.json" -Encoding utf8
    $sums | Set-Content "$dir/SHA256SUMS.txt" -Encoding ascii
}
"PASS  P4 client and server  $hash"
$sums
