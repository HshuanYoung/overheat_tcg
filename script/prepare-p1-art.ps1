# Copy the P1 exercises, P2 starter and P3 fixtures from the original pack.
param(
    [string]$Archive = (Join-Path $PSScriptRoot '../pics.tar.gz'),
    [string]$Assets = (Join-Path $PSScriptRoot '../assets.tar.gz')
)
$ErrorActionPreference = 'Stop'
$ids = @(
    '103000080','103000081','103000083','103000137','103000138','103000189',
    '103000274','103000333','103000420','103090074','103090253','103090076',
    '103000334','103090329','203000096','102050090','105110110','104030307',
    '304020009','304030075','105000116',
    # P2 also reuses 103090076 and 103090253 above.
    '105110348','105110224','105110226','105120264','105120265','205110041',
    '104020067','104010219','104020250','104020251','103000215',
    # Remaining P3 A units.
    '101130231','101130233','102000245','102050240','102050356','104000263',
    # Resonance reuses 103000081 above. Pursuit uses the original U face.
    '103090422','103090327','104000175','102000092','102050144','102050085','103000493',
    # Five-color support also reuses five plain units and Escape.
    '101000280','102000278','105000324','102000277','102050086','104020121','102000483'
)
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
Write-Output "Verified $($ids.Count) P1/P2/P3 card faces."
