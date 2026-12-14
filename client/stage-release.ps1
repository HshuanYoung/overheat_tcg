param([string]$Version = '1.0.0', [string]$OutputRoot)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid client version' }
if (!$OutputRoot) { $OutputRoot = "$PSScriptRoot\..\build\$Version" }
$root = [IO.Path]::GetFullPath($OutputRoot)
$target = "$root\server-upload"
$manifest = "$root\release\verification\client-package.log"
$proof = Get-Content -LiteralPath $manifest
if (!($proof -match "^cn\.ohtcg\.overheat $([regex]::Escape($Version)) .*signer SHA256 [0-9a-f]{64}$")) {
    throw 'Verify the Android release before staging'
}
New-Item -ItemType Directory -Force -Path $target | Out-Null
$hashes = foreach ($platform in 'Windows.zip', 'Android.apk') {
    $source = "overheat-$Version-$platform"
    $name = "overheat-$platform"
    Copy-Item -LiteralPath "$root\release\$source" -Destination "$target\$name"
    $sha = (Get-FileHash -LiteralPath "$target\$name" -Algorithm SHA256).Hash
    if ($proof -notcontains "$source SHA256 $sha") { throw "Unexpected digest for $source" }
    $sha.ToLowerInvariant() + '  ' + $name
}
$utf8 = [Text.UTF8Encoding]::new($false)
$deploy = [IO.File]::ReadAllText("$PSScriptRoot\..\deploy\stage-downloads.sh").Replace("`r`n", "`n")
[IO.File]::WriteAllText("$target\stage-downloads.sh", $deploy, $utf8)
[IO.File]::WriteAllText("$target\SHA256SUMS", ($hashes -join "`n") + "`n", $utf8)
$archive = "$root\overheat-$Version-server.tar"
& tar.exe -cf $archive -C $root server-upload/stage-downloads.sh server-upload/SHA256SUMS server-upload/overheat-Windows.zip server-upload/overheat-Android.apk
if ($LASTEXITCODE) { throw 'Could not create upload archive' }
Get-FileHash -LiteralPath $archive -Algorithm SHA256
