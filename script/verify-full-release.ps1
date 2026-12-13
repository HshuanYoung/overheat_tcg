# Run after the Windows and Android package and parity checks.
param([switch]$Check)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path "$PSScriptRoot/..").Path
$dir = "$root/reports/P3-full"
$coverage = Get-Content "$dir/effect-coverage.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$mobile = Get-Content "$dir/android-parity.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$summary = $coverage.summary
if ($coverage.mode -ne 'web-lua' -or $coverage.rows.Count -ne 956 -or
    $coverage.groups.all.resolved -ne 895 -or $coverage.groups.all.marker -ne 41 -or
    $coverage.groups.all.replacement -ne 1 -or $coverage.groups.all.plain -ne 19) {
    throw 'Check each resolved effect, native marker and movement replacement'
}
if ($summary.matched -ne 956 -or $summary.cases -ne 956 -or $summary.webErrors -or
    $summary.printings -ne 650 -or $summary.ids -ne 644 -or $summary.effectInstances -ne 937 -or
    $summary.uniqueEffects -ne 926 -or $mobile.matched -ne 956 -or $mobile.differences.Count) {
    throw 'Incomplete or inconsistent all-card parity reports'
}
$expected = Get-Content "$root/build/p1-native/full/pack.inc" -Tail 1
if ($expected -notmatch '[0-9a-f]{64}') { throw 'Missing embedded pack digest' }
$version = $Matches[0]
$files = [ordered]@{
    'Overheat-P3full-Windows.zip' = @('liboverheat.dll')
    'Overheat-P3full-Android.apk' = @('lib/arm64-v8a/liboverheat.so','lib/x86_64/liboverheat.so')
}
$packages = foreach ($file in $files.Keys) {
    $archive = [System.IO.Compression.ZipFile]::OpenRead("$dir/$file")
    try {
        foreach ($lib in $files[$file]) {
            $entry = $archive.GetEntry($lib)
            if (!$entry) { throw "Missing $lib in $file" }
            $reader = [IO.StreamReader]::new($entry.Open(),[Text.Encoding]::ASCII)
            try { $binary = $reader.ReadToEnd() } finally { $reader.Dispose() }
            if (!$binary.Contains($version) -or $binary.Contains('@native/full/probe.lua')) {
                throw "Unexpected rules or test fixture code in $lib"
            }
        }
    } finally { $archive.Dispose() }
    [ordered]@{file=$file; sha256=(Get-FileHash "$dir/$file" -Algorithm SHA256).Hash.ToLowerInvariant()
        bytes=(Get-Item "$dir/$file").Length; libraries=$files[$file]}
}
$report = [ordered]@{schema=1; version='0.3.2'; pack=$version; packages=$packages
    coverage=$summary; cases=$coverage.groups.all; androidCases=$mobile.matched
    cardImages=649; androidTestDevice='Android x86_64 emulator'; build='offline test'}
$json = $report | ConvertTo-Json -Depth 8
$sums = ($packages | ForEach-Object { $_.sha256 + '  ' + $_.file }) -join [Environment]::NewLine
$rows = foreach ($group in ($coverage.rows | Group-Object ref)) {
    $sample = $group.Group[0]
    $counts = @{}
    foreach ($case in $group.Group) {
        if (!$case.matched) { throw "Unverified $($case.ref) effect $($case.index)" }
        $counts[$case.status] = 1 + [int]$counts[$case.status]
    }
    [PSCustomObject][ordered]@{
        '卡牌版本' = $group.Name
        '名称' = $sample.name
        '效果条数' = $group.Count - [int]$counts.plain
        '已进入结算回调' = [int]$counts.resolved
        '静态标记' = [int]$counts.marker
        '区域替换' = [int]$counts.replacement
        '无效果' = [int]$counts.plain
        '对照场景数' = $group.Count
        '已核对平台' = 'Web / Windows / Android x86_64'
    }
}
if ($rows.Count -ne 650) { throw 'Unexpected number of verified printings' }
$csv = ($rows | ConvertTo-Csv) -join [Environment]::NewLine
$csvPath = Join-Path $dir 'cards.csv'
if ($Check) {
    if ([IO.File]::ReadAllText($csvPath).TrimEnd() -cne $csv) { throw 'Card coverage drift' }
} else {
    [IO.File]::WriteAllText($csvPath,$csv+[Environment]::NewLine,[Text.UTF8Encoding]::new($true))
}
foreach ($pair in @{'manifest.json'=$json;'SHA256SUMS.txt'=$sums}.GetEnumerator()) {
    $path = Join-Path $dir $pair.Key
    $text = $pair.Value + [Environment]::NewLine
    if ($Check) {
        if ([IO.File]::ReadAllText($path) -cne $text) { throw "Mismatch in $path" }
    } else {
        [IO.File]::WriteAllText($path,$text,[Text.UTF8Encoding]::new($false))
    }
}
Write-Output "PASS Windows x64, Android arm64 + x86_64  $version"
Write-Output $sums
