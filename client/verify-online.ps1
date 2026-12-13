param(
    [string]$Server = "$PSScriptRoot\..\build\p4\overheat_online.exe",
    [switch]$Capture
)
$ErrorActionPreference = "Stop"
$tools = [IO.Path]::GetFullPath("$PSScriptRoot\..\build\p1-godot")
$game = "$PSScriptRoot\godot"
$godot = "$tools\standalone\Godot_v4.5.1-stable_win64_console.exe"
$script = "$PSScriptRoot\verify_online.gd"
$dir = "$tools\p4-local-$PID"
$api = $null
$save = @{}
foreach ($key in 'APPDATA','LOCALAPPDATA','P4_LOOPBACK','OVERHEAT_TICKETS') {
    $save[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
try {
    $env:APPDATA = "$dir\Roaming"
    $env:LOCALAPPDATA = "$dir\Local"
    New-Item -Type Directory -Force $env:APPDATA,$env:LOCALAPPDATA | Out-Null
    $env:OVERHEAT_TICKETS = "$dir\test-identities.json"
    $ids = @{}
    foreach ($id in 1..3) {
        $ids["guest$id"] = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
    }
    $ids | ConvertTo-Json -Compress | Set-Content -Encoding utf8NoBOM -LiteralPath $env:OVERHEAT_TICKETS
    $api = Start-Process -FilePath $Server -ArgumentList '--port','0' -WindowStyle Hidden -PassThru -RedirectStandardOutput "$dir\server.log" -RedirectStandardError "$dir\server.err"
    for ($i=0; $i -lt 120 -and !$api.HasExited; $i++) {
        Start-Sleep -Milliseconds 100
        $line = Get-Content -Path "$dir\server.log" -First 1
        if ($line -match 'LISTENING (127\.0\.0\.1:\d+)') {
            $env:P4_LOOPBACK = "ws://"+$Matches[1]
            break
        }
    }
    if (!$line -or $line -notmatch 'LISTENING 127\.0\.0\.1:\d+') {throw "Loopback service did not start. See $dir\server.err"}
    $opts = @('--path',('"' + $game + '"'),'--script',('"' + $script + '"'))
    if ($Capture) { $opts += @('--windowed','--resolution','1280x720','--position','-2600,20','--','--capture') }
    else { $opts += '--headless' }
    $log = "$tools\verify-online.log"
    $err = "$tools\verify-online.err"
    $test = Start-Process -WindowStyle Hidden -FilePath $godot -PassThru -ArgumentList $opts -RedirectStandardOutput $log -RedirectStandardError $err
    if (!$test.WaitForExit(120000)) {
        $test.Kill()
        throw 'Online UI tests timed out'
    }
    Get-Content -Path $log,$err -Encoding utf8 | Select-Object -First 35
    if ($test.ExitCode -or (Select-String -Path $err -Pattern 'ERROR:|FAIL:' -Quiet) -or
        -not (Select-String -Path $log -Pattern 'ONLINE UI passed' -Quiet)) {throw "Check $err and $log"}
} finally {
    if ($api -and !$api.HasExited) {
        $api.Kill()
        $api.WaitForExit()
    }
    Remove-Item -LiteralPath "$dir\test-identities.json" -ErrorAction SilentlyContinue
    foreach ($key in $save.Keys) {
        [Environment]::SetEnvironmentVariable($key,$save[$key],'Process')
    }
}
