# Copy just the playable printings. A second rarity uses a separate PR image
# while an adjusted printing shares its original face.
param(
    [string]$Archive = (Join-Path $PSScriptRoot '../pics.tar.gz'),
    [string]$Assets = (Join-Path $PSScriptRoot '../assets.tar.gz')
)
$ErrorActionPreference = 'Stop'
$printings = foreach ($line in Get-Content -LiteralPath (Join-Path $PSScriptRoot '../native/src/printings.hpp')) {
    if ($line -match '^\s*\{"(\d{9}):([A-Z]+)(:adjusted)?"') {
        [PSCustomObject]@{ Id=$Matches[1]; Rarity=$Matches[2]; Adjusted=[bool]$Matches[3] }
    }
}
# OHR illustrations are named after the characters in the archive. The P5
# staging script handles these separately, including adjusted printings.
$ids = foreach ($group in $printings | Where-Object { !$_.Adjusted -and $_.Rarity -ne 'OHR' } | Group-Object Id) {
    $group.Name
    if ($group.Count -gt 1) {
        if ($group.Count -ne 2 -or 'PR' -notin $group.Group.Rarity) { throw "Unexpected printings for $($group.Name)" }
        "PR/$($group.Name)"
    }
}
if ($printings.Count -ne 654 -or $ids.Count -ne 649) { throw 'Check the P5 printing list and image mapping' }
$destination = Join-Path $PSScriptRoot '../client/godot/art'
$files = $ids | ForEach-Object { "pics/$_.jpg" }
if ((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash -ne '392e451b6dfabe21babd5aaba63d733229c3002e22f75d9aea01c0cb127c498b') {
    throw 'Expected the original P0 pics.tar.gz. Check the asset manifest before replacing card faces.'
}
New-Item -ItemType Directory -Path $destination -Force | Out-Null
tar.exe -xf $Assets -C $destination --strip-components=2 assets/card_bg/default_card_bg.jpg
if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath (Join-Path $destination 'default_card_bg.jpg')).Hash -ne 'B87DFA9F6810F0166F85C60B7AC65F11DCD3411B237526E07D832FCF23CEE407') {
    throw 'Expected original default card back from assets.tar.gz'
}
tar.exe -xf $Archive -C $destination --strip-components=1 @files
if ($LASTEXITCODE -ne 0) { throw 'Could not unpack card faces' }
foreach ($id in $ids) {
    $file = Get-Item -LiteralPath (Join-Path $destination "$id.jpg")
    if (!$file.Length) { throw "Empty image $id" }
    # Some original files use a JPG extension on PNG bytes. Preserve the content.
    $magic = [BitConverter]::ToString([IO.File]::ReadAllBytes($file.FullName),0,4)
    if ($magic -eq '89-50-4E-47') {
        Move-Item -LiteralPath $file.FullName -Destination (Join-Path $destination "$id.png") -Force
    } elseif (!$magic.StartsWith('FF-D8-FF')) {
        throw "Unexpected image format $id"
    }
}
Write-Output "Verified $($ids.Count) standard and PR faces. Stage OHR art with prepare-p5-art.py."
