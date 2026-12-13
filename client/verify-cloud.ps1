param(
    [switch]$Live,
    [switch]$Library,
    [switch]$Editor,
    [string]$CredentialFile,
    [switch]$Capture
)
# The default test never opens a socket. Live is opt-in and only for two
# dedicated test identities in the staging service's isolated queue.
$ErrorActionPreference = 'Stop'
if ($Editor -and !$Live) {throw '-Editor requires explicit -Live and dedicated test accounts'}
$root = [IO.Path]::GetFullPath("$PSScriptRoot\..")
$tools = "$root\build\p1-godot"
$godot = "$tools\standalone\Godot_v4.5.1-stable_win64_console.exe"
$profile = "$tools\qa-cloud-$PID"
$label = if ($Live) {'live'} else {'mock'}
$log = "$tools\verify-cloud-$label.log"
$err = "$tools\verify-cloud-$label.err"
$old = @{}
foreach ($key in 'APPDATA','LOCALAPPDATA','OVERHEAT_QA_CREDENTIALS') {
    $old[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
try {
    $env:APPDATA = "$profile\Roaming"
    $env:LOCALAPPDATA = "$profile\Local"
    New-Item -ItemType Directory -Force -Path $env:APPDATA,$env:LOCALAPPDATA | Out-Null
    $opts = @('--path',('"' + "$PSScriptRoot\godot" + '"'),'--script',('"' + "$PSScriptRoot\verify_cloud.gd" + '"'))
    if ($Live) {
        if ($Capture -or !$CredentialFile) {throw 'Live requires -CredentialFile without -Capture'}
        $file = Get-Item -LiteralPath $CredentialFile
        if ($file.PSIsContainer -or !$file.FullName.StartsWith("$root\build\",[StringComparison]::OrdinalIgnoreCase) -or
            $file.LinkType -or $file.Extension -ne '.json' -or $file.Length -gt 8192) {
            throw 'Expected a small temporary build/ JSON file containing two isolated staging accounts'
        }
        $env:OVERHEAT_QA_CREDENTIALS = $file.FullName
        $opts += @('--headless','--','--live')
        if ($Library -or $Editor) { $opts += '--library' }
        if ($Editor) { $opts += '--editor' }
    } elseif ($Capture) {
        $opts += @('--windowed','--resolution','1280x720','--position','-2600,20','--','--capture')
    } else {
        $opts += '--headless'
    }
    $test = Start-Process -WindowStyle Hidden -FilePath $godot -PassThru -ArgumentList $opts -RedirectStandardOutput $log -RedirectStandardError $err
    if (!$test.WaitForExit(180000)) {
        $test.Kill()
        throw 'Client verification timed out'
    }
    Get-Content -Path $log,$err -Encoding utf8 | Where-Object {$_ -match '^(CLOUD |FAIL: )'}
    if ($test.ExitCode -or (Select-String -Path $err -Pattern 'ERROR:|FAIL:' -Quiet) -or
        -not (Select-String -Path $log -Pattern "CLOUD $label passed" -Quiet)) {
        throw "Cloud $label test failed. Check verify-cloud-$label.log and .err in build/p1-godot"
    }
} finally {
    foreach ($key in $old.Keys) {
        [Environment]::SetEnvironmentVariable($key,$old[$key],'Process')
    }
}
