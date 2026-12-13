param(
    [string]$Sdk = "$env:LOCALAPPDATA\Android\Sdk",
    [string]$Jdk = 'D:\software\Android\Android Studio\jbr',
    [string]$NdkVersion = '28.2.13676358',
    [string]$LlvmBin = "$PSScriptRoot\..\build\p1-tools\llvm-mingw-20261202-ucrt-x86_64\bin",
    [ValidatePattern('^[0-9a-f]{64}$')][string]$ExpectedBackend,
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
$out = "$tools\out-p4-motion"
$reports = "$root\reports\P4-motion"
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
$previous = @{}
try {
    foreach ($key in $localEnvironment.Keys) {
        $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
        [Environment]::SetEnvironmentVariable($key, $localEnvironment[$key], 'Process')
    }
    New-Item -ItemType Directory -Force -Path $env:APPDATA,$env:LOCALAPPDATA,$env:ANDROID_USER_HOME,
        $env:TEMP,"$out\Windows",$reports,"$tools\standalone\editor_data" | Out-Null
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
    Invoke-TrainingEditor 'verify' @('--script', 'res://verify.gd', '--quit-after', '240')
    if ((Select-String -Path "$tools\verify.log" -Pattern 'GDExtension .* step=done').Count -ne 5) {
        throw 'Missing scenario completions'
    }
    $motionChecks = [ordered]@{
        changes = '^duel_changes checks=[0-9]+ failures=0$'
        motion = '^duel_motion checks=[0-9]+ submissions=[0-9]+ failures=0$'
        signatures = '^SIGNATURES .* failures=0$'
    }
    foreach ($check in $motionChecks.Keys) {
        $scriptPath = [IO.Path]::GetFullPath("$PSScriptRoot\verify_$check.gd")
        Invoke-TrainingEditor "verify-$check" @('--script', $scriptPath, '--quit-after', '3000')
        if (-not (Select-String -Path "$tools\verify-$check.log" -Pattern $motionChecks[$check] -Quiet)) {
            throw "Duel $check checks incomplete. See $tools\verify-$check.log"
        }
    }
    foreach ($stage in 'verify-p4', 'verify-p4-bundled') {
        $verifyArgs = @('--script', 'res://verify_duel.gd', '--quit-after', '3000')
        if ($stage -eq 'verify-p4-bundled') { $verifyArgs += @('--', '--bundled') }
        Invoke-TrainingEditor $stage $verifyArgs
        if (-not (Select-String -Path "$tools\$stage.log" -Pattern 'OFFLINE UI passed' -Quiet)) {
            throw "Offline UI checks incomplete. See $tools\$stage.log"
        }
    }
    $fullTest = [IO.Path]::GetFullPath("$PSScriptRoot\verify_full.gd")
    Invoke-TrainingEditor 'verify-full' @('--script',$fullTest,'--quit-after','20000')
    if (-not (Select-String -Path "$tools\verify-full.log" -Pattern 'FULL UI passed' -Quiet)) {
        throw "Full-library UI checks incomplete. See $tools\verify-full.log"
    }
    $cloudTest = [IO.Path]::GetFullPath("$PSScriptRoot\verify_cloud.gd")
    Invoke-TrainingEditor 'verify-cloud' @('--script',$cloudTest,'--quit-after','3000')
    if (-not (Select-String -Path "$tools\verify-cloud.log" -Pattern 'CLOUD MOCK passed' -Quiet) -or
        -not (Select-String -Path "$tools\verify-cloud.log" -Pattern 'CLOUD editor passed' -Quiet)) {
        throw "Sign-in checks incomplete. See $tools\verify-cloud.log"
    }
    if ($Capture) {
        $editorArgs = @('--path', ('"' + $game + '"'), '--windowed', '--resolution', '1280x720',
            '--position', '-2600,20', '--script', 'res://verify_duel.gd', '--quit-after', '6000', '--', '--capture')
        $process = Start-Process -FilePath $editor -WindowStyle Hidden -ArgumentList $editorArgs -Wait -PassThru -RedirectStandardOutput "$tools\capture-p4.log" -RedirectStandardError "$tools\capture-p4.err"
        if ($process.ExitCode -or (Select-String -Path "$tools\capture-p4.err" -Pattern 'ERROR:|FAIL:' -Quiet) -or
            -not (Select-String -Path "$tools\capture-p4.log" -Pattern 'OFFLINE UI passed' -Quiet)) {
            throw "Graphical checks failed. See $tools\capture-p4.err"
        }
        $editorArgs = @('--path', ('"' + $game + '"'), '--windowed', '--resolution', '1280x720',
            '--position', '-2600,20', '--script', ('"' + $fullTest + '"'), '--quit-after', '20000', '--', '--capture', '--bundled')
        $process = Start-Process -FilePath $editor -WindowStyle Hidden -ArgumentList $editorArgs -Wait -PassThru -RedirectStandardOutput "$tools\capture-full.log" -RedirectStandardError "$tools\capture-full.err"
        if ($process.ExitCode -or (Select-String -Path "$tools\capture-full.err" -Pattern 'ERROR:|FAIL:' -Quiet) -or
            -not (Select-String -Path "$tools\capture-full.log" -Pattern 'FULL UI passed' -Quiet)) {
            throw "Full library graphical checks failed. See $tools\capture-full.err"
        }
    }
    Invoke-TrainingEditor 'export-windows' @('--export-release', 'Windows', "$out\Windows\Overheat.exe")
    $test = Start-Process -FilePath "$out\Windows\Overheat.exe" -WindowStyle Hidden -WorkingDirectory "$out\Windows" -ArgumentList '--headless --quit-after 15' -Wait -PassThru -RedirectStandardOutput "$tools\win-run.log" -RedirectStandardError "$tools\win-run.err"
    if ($test.ExitCode -or (Select-String -Path "$tools\win-run.err" -Pattern 'ERROR:|FAIL:' -Quiet)) {
        throw "Windows release runtime failed ($($test.ExitCode)). See $tools\win-run.err"
    }
    Copy-Item -LiteralPath "$game\NOTICES.txt" -Destination "$out\Windows\NOTICES.txt"
    $files = 'Overheat.exe', 'liboverheat.dll', 'NOTICES.txt' | ForEach-Object { "$out\Windows\$_" }
    $win = "$reports\Overheat-P4-motion-Windows.zip"
    $apk = "$reports\Overheat-P4-motion-Android.apk"
    Compress-Archive -LiteralPath $files -DestinationPath $win -Force
    $checks = @("Rule pack $(@($hashes)[0])", "Lua backend $backend")
    $checks += Test-PackagedLibrary $win 'win64' 'liboverheat.dll'
    $archives = @($win)
    if (-not $WindowsOnly) {
        Invoke-TrainingEditor 'export-android' @('--export-debug', 'Android', "$out\Overheat.apk")
        Copy-Item -LiteralPath "$out\Overheat.apk" -Destination $apk
        foreach ($abi in 'arm64-v8a','x86_64') {
            $checks += Test-PackagedLibrary $apk $abi "lib/$abi/liboverheat.so"
        }
        $archives += $apk
    }
    foreach ($archive in $archives) {
        $checks += "$([IO.Path]::GetFileName($archive)) SHA256 $((Get-FileHash -LiteralPath $archive).Hash)"
    }
    New-Item -ItemType Directory -Force -Path "$reports\verification" | Out-Null
    foreach ($name in 'verify','verify-changes','verify-motion','verify-signatures','verify-p4','verify-p4-bundled','verify-full','verify-cloud') {
        Copy-Item -LiteralPath "$tools\$name.log" -Destination "$reports\verification\client-$name.log"
    }
    $checks | Set-Content -LiteralPath "$reports\verification\client-package.log" -Encoding utf8
    $checks
} finally {
    foreach ($key in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process')
    }
}
