param(
    [string]$Sdk = "$env:LOCALAPPDATA\Android\Sdk",
    [string]$Jdk = 'D:\software\Android\Android Studio\jbr',
    [string]$NdkVersion = '28.2.13676358',
    [string]$LlvmBin = "$PSScriptRoot\..\build\p1-tools\llvm-mingw-20261202-ucrt-x86_64\bin",
    [ValidatePattern('^[0-9a-f]{64}$')][string]$ExpectedBackend,
    [string]$OutputRoot,
    [switch]$SkipBuild,
    [switch]$WindowsOnly,
    [switch]$Capture
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath("$PSScriptRoot\..")
$tools = "$root\build\p1-godot"
$game = "$PSScriptRoot\godot"
$editor = "$tools\standalone\Godot_v4.5.1-stable_win64_console.exe"
$settings = "$tools\standalone\editor_data\editor_settings-4.5.tres"
$versionLine = Select-String -LiteralPath "$game\project.godot" -Pattern '^config/version="(\d+\.\d+\.\d+)"$'
if (!$versionLine) { throw 'Missing client version in project.godot' }
$releaseVersion = $versionLine.Matches[0].Groups[1].Value
$signingDir = Join-Path $env:LOCALAPPDATA 'Overheat\Signing\cn.ohtcg.overheat'
if (!$OutputRoot) { $OutputRoot = "$root\build\$releaseVersion" }
$OutputRoot = [IO.Path]::GetFullPath($OutputRoot)
$out = "$OutputRoot\export"
$reports = "$OutputRoot\release"
$assets = @(
    'sfx/attack.wav', 'sfx/defend.wav', 'sfx/shatter.wav', 'sfx/dissolve.wav',
    'sfx/play.wav', 'sfx/flip.wav', 'sfx/hurt.wav', 'sfx/land.wav',
    'sfx/sword.png', 'sfx/shield.png', 'sfx/104010124.ogv',
    'OHR/101100096.png', 'OHR/102050090.png', 'OHR/105110115.png',
    'OHR/101140098.png', 'OHR/103000082.png', 'OHR/104010124.png',
    'site/login.jpg', 'site/basic.jpg', 'site/prize.jpg', 'site/fav_card.jpg',
    'default_card_bg.jpg', 'site/back_1.jpg', 'site/back_2.jpg', 'site/back_3.jpg', 'site/back_4.jpg',
    'site/fav_card_1.jpg', 'site/fav_card_2.jpg', 'site/fav_card_3.jpg', 'site/fav_card_4.jpg', 'site/fav_card_5.jpg'
)
Add-Type -AssemblyName System.IO.Compression.FileSystem
& python.exe "$root\script\prepare-p5-art.py"
if ($LASTEXITCODE) { throw 'Could not stage OHR and site images' }
$utf8 = [Text.UTF8Encoding]::new($false)
if (-not (Test-Path "$tools\standalone\_sc_")) { throw 'Use a self-contained editor only' }
if (-not $SkipBuild) {
    $platform = if ($WindowsOnly) { 'win64' } else { 'all' }
    & "$PSScriptRoot\build.ps1" -Platform $platform -Sdk $Sdk -NdkVersion $NdkVersion -LlvmBin $LlvmBin
}
$targets = if ($WindowsOnly) { 'win64' } else { 'win64','arm64-v8a','x86_64' }
$hashes = foreach ($target in $targets) {
    $version = Get-Content -LiteralPath "$tools\build-$target\core\full\pack.inc" -Tail 1
    if ($version -notmatch 'PACK_VERSION=.*?([a-f0-9]{64})') { throw "Missing rule pack for $target" }
    $Matches[1]
}
if (@($hashes | Select-Object -Unique).Count -ne 1) { throw 'Rule pack versions differ. Rebuild all client platforms.' }
Write-Output ("Full-library rules " + @($hashes)[0])
Push-Location -LiteralPath $root
try {
    & node --import tsx script/tutorial-presets.mts --pack (@($hashes)[0])
    if ($LASTEXITCODE) { throw 'Rebuild tutorial presets with node --import tsx script/tutorial-presets.mts --write' }
} finally { Pop-Location }
$backends = foreach ($target in $targets) {
    $digest = (Get-Content -LiteralPath "$tools\build-$target\core\full\backend.sha256" -Raw).Trim()
    if ($digest -cnotmatch '^[a-f0-9]{64}$') { throw "Invalid Lua backend digest for $target" }
    $digest
}
if (@($backends | Select-Object -Unique).Count -ne 1 -or ($ExpectedBackend -and @($backends)[0] -ne $ExpectedBackend)) {
    throw 'Lua backend mismatch. Rebuild all client platforms.'
}
$backend = @($backends)[0]
Write-Output "Full-library backend $backend"

function Test-PackagedLibrary([string]$archivePath, [string]$target, [string]$entryName) {
    $full = "$tools\build-$target\core\full"
    $archive = [IO.Compression.ZipFile]::OpenRead($archivePath)
    try {
        $entry = $archive.GetEntry($entryName)
        if (!$entry -or $entry.Length -gt 64MB) { throw "Invalid $target library in $archivePath" }
        $stream = $entry.Open()
        $buffer = [IO.MemoryStream]::new()
        try {
            $stream.CopyTo($buffer)
            $buffer.Position = 0
            $actual = (Get-FileHash -InputStream $buffer -Algorithm SHA256).Hash
            # Latin-1 is a bijection on bytes. An ordinal search retains NULs,
            # non-ASCII text, and the exact source line endings in the library.
            $encoding = [Text.Encoding]::GetEncoding(28591)
            $binary = $encoding.GetString($buffer.ToArray())
        } finally {
            $stream.Dispose()
            $buffer.Dispose()
        }
    } finally { $archive.Dispose() }
    $built = "$game\bin\$target\$([IO.Path]::GetFileName($entryName))"
    if ($actual -ne (Get-FileHash -LiteralPath $built).Hash -or !$binary.Contains(@($hashes)[0])) {
        throw "Stale or incompatible $target library"
    }
    foreach ($file in 'runtime.lua','src\services\EventEngine.lua') {
        $source = $encoding.GetString([IO.File]::ReadAllBytes("$full\$file"))
        if (!$source -or !$binary.Contains($source)) { throw "$target is missing the complete $file" }
    }
    $probe = $encoding.GetString([IO.File]::ReadAllBytes("$full\native\full\probe.lua"))
    if ($binary.Contains('@native/full/probe.lua') -or $binary.Contains($probe)) { throw "Test probe embedded in $target" }
    if ((Get-Content -LiteralPath "$full\backend.sha256" -Raw).Trim() -ne $backend) { throw "$target changed during export" }
    "$target $entryName SHA256 $actual. Matched build, rule pack, complete runtime.lua and EventEngine.lua. No probe."
}

function Test-BundledArt([string]$archivePath, [string[]]$assets) {
    $entries = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    if ($archivePath.EndsWith('.apk')) {
        $archive = [IO.Compression.ZipFile]::OpenRead($archivePath)
        try {
            foreach ($entry in $archive.Entries) {
                if ($entry.Length -gt 0 -and $entry.FullName.StartsWith('assets/')) {
                    [void]$entries.Add($entry.FullName.Substring(7))
                }
            }
        } finally { $archive.Dispose() }
    } else {
        # Godot 4.5 embeds a v3 PCK. Read its directory only, without loading
        # the entire EXE or mistaking source code references for packed images.
        $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($archivePath))
        try {
            [void]$reader.BaseStream.Seek(-12, [IO.SeekOrigin]::End)
            $size = $reader.ReadInt64()
            if ($reader.ReadUInt32() -ne 0x43504447) { throw 'Missing Windows PCK footer' }
            $base = $reader.BaseStream.Seek(-12-$size, [IO.SeekOrigin]::End)
            if ($reader.ReadUInt32() -ne 0x43504447 -or $reader.ReadInt32() -ne 3) { throw 'Unexpected PCK format' }
            $reader.BaseStream.Position = $base + 32
            $index = $reader.ReadInt64()
            $reader.BaseStream.Position = $base + $index
            $count = $reader.ReadUInt32()
            for ($i = 0; $i -lt $count; $i++) {
                $path = [Text.Encoding]::UTF8.GetString($reader.ReadBytes($reader.ReadInt32())).TrimEnd([char]0)
                [void]$reader.ReadInt64() # offset
                if ($reader.ReadInt64() -gt 0) { [void]$entries.Add($path) }
                [void]$reader.BaseStream.Seek(20, [IO.SeekOrigin]::Current) # MD5, flags
            }
        } finally { $reader.Dispose() }
    }
    if (!$entries.Contains('tutorial_presets.json')) { throw "Missing tutorial presets in $archivePath" }
    $pets = @('pets/truth.png', 'pets/sarara.png', 'pets/kelier.png')
    foreach ($asset in @($assets) + $pets + 'truth.png') {
        # Theora streams are packed directly, without an import remap.
        if ($asset.EndsWith('.ogv')) {
            if (!$entries.Contains("art/$asset")) { throw "Missing video $asset in $archivePath" }
            continue
        }
        $file = if ($asset -eq 'truth.png' -or $asset -in $pets) { "$asset.import" } else { "art/$asset.import" }
        $remap = Select-String -LiteralPath "$game/$file" -Pattern '^path="res://(.+)"$'
        if (!$remap -or !$entries.Contains($file) -or !$entries.Contains($remap.Matches[0].Groups[1].Value)) {
            throw "Missing resource or import for $asset in $archivePath"
        }
    }
    "$([IO.Path]::GetFileName($archivePath)) includes the application icon, $($pets.Count) pet atlases and $($assets.Count) images, sounds and videos."
}

function Get-SignerDigest([string]$apkPath) {
    $proof = & "$androidTools\apksigner.bat" verify --print-certs $apkPath
    $match = $proof | Select-String '^Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})$'
    if ($LASTEXITCODE -or !$match) { throw "Could not verify Android signature for $apkPath" }
    $match.Matches[0].Groups[1].Value
}

function Test-AndroidRelease([string]$apkPath) {
    $androidTools = Get-ChildItem -LiteralPath "$Sdk\build-tools" -Directory |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1 -ExpandProperty FullName
    $badging = & "$androidTools\aapt.exe" dump badging $apkPath
    if ($LASTEXITCODE -or !($badging -match "^package: name='cn\.ohtcg\.overheat' versionCode='18' versionName='$([regex]::Escape($releaseVersion))'")) {
        throw 'Android package identifier or version is not upgrade compatible'
    }
    if (!($badging -cmatch "^application-label:'Overheat TCG'") -or !($badging -match "^application-icon-") -or ($badging -match '^application-debuggable')) {
        throw 'Android application name or launcher icon missing'
    }
    $signer = Get-SignerDigest $apkPath
    if ($signer -ne $env:OVERHEAT_ANDROID_CERT_SHA256) {
        throw 'Android release certificate fingerprint mismatch'
    }
    "cn.ohtcg.overheat $releaseVersion (18), signer SHA256 $signer"
}

function Invoke-TrainingEditor([string]$stage, [string[]]$editorArgs) {
    $log = "$tools\$stage.log"
    & $editor --headless --path $game @editorArgs *> $log
    if ($LASTEXITCODE -or (Select-String -Path $log -Pattern 'ERROR:|FAIL:|CrashHandlerException' -Quiet)) {
        throw "Godot stage $stage failed. See $log"
    }
}

$localEnvironment = @{
    JAVA_HOME=$Jdk; ANDROID_HOME=$Sdk; ANDROID_SDK_ROOT=$Sdk
    ANDROID_USER_HOME="$tools\profile\.android"; GRADLE_USER_HOME="$tools\profile\.gradle"
    USERPROFILE="$tools\profile"; HOME="$tools\profile"; APPDATA="$tools\profile\Roaming"
    LOCALAPPDATA="$tools\profile\Local"; TEMP="$tools\tmp"; TMP="$tools\tmp"
    PATH="$Jdk\bin;$Sdk\platform-tools;$env:PATH"
}
if (!$WindowsOnly -and !$env:GODOT_ANDROID_KEYSTORE_RELEASE_PATH) {
    $localEnvironment.GODOT_ANDROID_KEYSTORE_RELEASE_PATH = "$signingDir\release.keystore"
    $localEnvironment.GODOT_ANDROID_KEYSTORE_RELEASE_USER = 'overheat'
    $protectedPassword = Get-Content -LiteralPath "$signingDir\password.dpapi" -Raw | ConvertTo-SecureString
    $localEnvironment.GODOT_ANDROID_KEYSTORE_RELEASE_PASSWORD = [System.Net.NetworkCredential]::new('', $protectedPassword).Password
    $localEnvironment.OVERHEAT_ANDROID_CERT_SHA256 = (Get-Content -LiteralPath "$signingDir\certificate.sha256" -Raw).Trim()
}
$previous = @{}
try {
    foreach ($key in $localEnvironment.Keys) {
        $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, $localEnvironment[$key], 'Process')
    }
    New-Item -ItemType Directory -Force -Path $env:APPDATA,$env:LOCALAPPDATA,$env:ANDROID_USER_HOME,
        $env:TEMP,"$out\Windows","$reports\verification","$tools\standalone\editor_data" | Out-Null
    if (-not (Test-Path $settings)) {
        [IO.File]::WriteAllLines($settings, @('[gd_resource type="EditorSettings" format=3]', '[resource]'), $utf8)
    }
    $config = foreach ($line in [IO.File]::ReadAllLines($settings)) {
        if ($line -match '^export/android/(android_sdk_path|java_sdk_path) =') { continue }
        $line
        if ($line -eq '[resource]') {
            'export/android/android_sdk_path = "' + $Sdk.Replace('\','/') + '"'
            'export/android/java_sdk_path = "' + $Jdk.Replace('\','/') + '"'
        }
    }
    [IO.File]::WriteAllLines($settings, $config, $utf8)
    Invoke-TrainingEditor 'import' @('--import')
    Invoke-TrainingEditor 'notices' @('--script', 'res://notices.gd')
    $licenses = [ordered]@{
        'Noto Sans SC'="$tools\NotoSansSC-OFL.txt"
        'godot-cpp'="$tools\godot-cpp\LICENSE.md"
        'Lua'="$tools\build-win64\core\lua\Lua-LICENSE.txt"
        'LLVM'="$LlvmBin\..\LICENSE.TXT"
        'MinGW-w64'="$LlvmBin\..\x86_64-w64-mingw32\share\mingw32\COPYING.MinGW-w64-runtime.txt"
        'Android NDK'="$Sdk\ndk\$NdkVersion\NOTICE"
        'Android NDK toolchain'="$Sdk\ndk\$NdkVersion\NOTICE.toolchain"
    }
    foreach ($title in $licenses.Keys) {
        $body = [IO.File]::ReadAllText($licenses[$title])
        [IO.File]::AppendAllText("$game\NOTICES.txt", [Environment]::NewLine + $title + [Environment]::NewLine + $body, $utf8)
    }
    $checksByScript = [ordered]@{
        'changes' = '^duel_changes checks=[0-9]+ failures=0$'
        'battle_ui' = '^BATTLE UI failures 0$'
        'choices' = '^CHOICES checks=[0-9]+ failures=0$'
        'opening' = '^PASS opening, hand reveal, reconnect and stack$'
        'cinema' = '^CINEMA checks=[0-9]+ failures=0$'
        'battle_flow' = '^BATTLE FLOW .*"done"'
        'site_sandbox' = '^SANDBOX failures 0$'
        'site_observer' = '^SITE OBSERVER failures 0$'
        'deck_share' = '^DECK SHARE failures 0$'
        'navigation' = '^NAVIGATION failures 0$'
        'tutorial' = '^TUTORIAL checks=[0-9]+ failures=0$'
        'custom' = '^CUSTOM failures 0$'
        'store' = '^STORE failures 0$'
    }
    foreach ($check in $checksByScript.Keys) {
        $scriptPath = [IO.Path]::GetFullPath("$PSScriptRoot\verify_$check.gd")
        $logName = "$releaseVersion-verify-$check"
        Invoke-TrainingEditor $logName @('--script', $scriptPath, '--quit-after', '3000')
        if (!(Select-String -Path "$tools\$logName.log" -Pattern $checksByScript[$check] -Quiet)) {
            throw "Incomplete checks. See $tools\$logName.log"
        }
        Copy-Item -LiteralPath "$tools\$logName.log" -Destination "$reports\verification\$logName.log"
        if ($Capture -and $check -in 'battle_ui','site_sandbox','navigation','tutorial','deck_share','custom','store') {
            $shots = "$reports\verification"
            $editorArgs = @('--path', ('"' + $game + '"'), '--windowed', '--resolution', '1600x900',
                '--position', '-5000,-5000', '--script', ('"' + $scriptPath + '"'), '--quit-after', '3000',
                '--', ('"--capture=' + $shots + '"'))
            $process = Start-Process -FilePath $editor -WindowStyle Hidden -ArgumentList $editorArgs -Wait -PassThru -RedirectStandardOutput "$shots\$check.log" -RedirectStandardError "$shots\$check.err"
            if ($process.ExitCode -or (Select-String -Path "$shots\$check.err" -Pattern 'ERROR:|FAIL:' -Quiet) -or
                !(Select-String -Path "$shots\$check.log" -Pattern $checksByScript[$check] -Quiet)) {
                throw "Graphical checks failed. See $shots\$check.err"
            }
        }
    }
    Invoke-TrainingEditor 'export-windows' @('--export-release', 'Windows', "$out\Windows\overheat.exe")
    $identity = (Get-Item -LiteralPath "$out\Windows\overheat.exe").VersionInfo
    if ($identity.ProductName -cne 'overheat' -or $identity.FileDescription -cne 'overheat' -or
        $identity.ProductVersion -ne "$releaseVersion.0" -or $identity.FileVersion -ne "$releaseVersion.0") {
        throw 'Windows resource metadata or version mismatch'
    }
    $test = Start-Process -FilePath "$out\Windows\overheat.exe" -WindowStyle Hidden -WorkingDirectory "$out\Windows" -ArgumentList '--headless --quit-after 360' -Wait -PassThru -RedirectStandardOutput "$tools\win-run.log" -RedirectStandardError "$tools\win-run.err"
    if ($test.ExitCode -or (Select-String -Path "$tools\win-run.err" -Pattern 'ERROR:|FAIL:' -Quiet)) {
        throw "Windows release runtime failed ($($test.ExitCode)). See $tools\win-run.err"
    }
    Copy-Item -LiteralPath "$game\NOTICES.txt" -Destination "$out\Windows\NOTICES.txt"
    $files = 'overheat.exe', 'liboverheat.dll', 'NOTICES.txt' | ForEach-Object { "$out\Windows\$_" }
    $win = "$reports\overheat-$releaseVersion-Windows.zip"
    $apk = "$reports\overheat-$releaseVersion-Android.apk"
    Compress-Archive -LiteralPath $files -DestinationPath $win -Force
    $checks = @("Rule pack $(@($hashes)[0])", "Lua backend $backend")
    $checks += Test-PackagedLibrary $win 'win64' 'liboverheat.dll'
    $checks += Test-BundledArt "$out\Windows\overheat.exe" $assets
    $archives = @($win)
    if (-not $WindowsOnly) {
        if ($env:OVERHEAT_ANDROID_CERT_SHA256 -notmatch '^[0-9a-fA-F]{64}$') { throw 'Release certificate SHA256 is required' }
        Invoke-TrainingEditor 'export-android' @('--export-release', 'Android', "$out\overheat.apk")
        Copy-Item -LiteralPath "$out\overheat.apk" -Destination $apk
        foreach ($abi in 'arm64-v8a','x86_64') {
            $checks += Test-PackagedLibrary $apk $abi "lib/$abi/liboverheat.so"
        }
        $checks += Test-BundledArt $apk $assets
        $checks += Test-AndroidRelease $apk
        $archives += $apk
    }
    foreach ($archive in $archives) {
        $checks += "$([IO.Path]::GetFileName($archive)) SHA256 $((Get-FileHash -LiteralPath $archive).Hash)"
    }
    $checks | Set-Content -LiteralPath "$reports\verification\client-package.log" -Encoding utf8
    $checks
} finally {
    foreach ($key in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process')
    }
}
