# Download pinned Godot files into the workspace. Do not change installed editors.
$ErrorActionPreference = 'Stop'
$tools = [IO.Path]::GetFullPath("$PSScriptRoot\..\build\p1-godot")
New-Item -ItemType Directory -Force -Path $tools | Out-Null
function Get-TrainingArchive([string]$name, [string]$uri, [string]$sha256) {
    $path = Join-Path $tools $name
    if (-not (Test-Path -LiteralPath $path)) {
        & curl.exe -fsSL --retry 2 --connect-timeout 15 -o "$path.download" $uri
        if ($LASTEXITCODE -or (Get-FileHash "$path.download").Hash -ne $sha256) {
            throw "Cannot verify $name"
        }
        Move-Item -LiteralPath "$path.download" -Destination $path
    } elseif ((Get-FileHash $path).Hash -ne $sha256) {
        throw "Unexpected SHA-256 for $name"
    }
    return $path
}
$base = 'https://godot-releases.nbg1.your-objectstorage.com/4.5.1-stable'
$commit = 'e83fd0904c13356ed1d4c3d09f8bb9132bdc6b77'
$fontBase = 'https://raw.githubusercontent.com/google/fonts/a85815a42757630ce188fdad368c2dfc444d4773/ofl/notosanssc'
$font = Get-TrainingArchive 'NotoSansSC.ttf' "$fontBase/NotoSansSC%5Bwght%5D.ttf" 'A3041811A78C361B1DE50F953C805E0244951C21C5BD412F7232EF0D899AF0DA'
$null = Get-TrainingArchive 'NotoSansSC-OFL.txt' "$fontBase/OFL.txt" '1C05C68C34F9708415AADA51F17E1B0092D2CEA709BF4A94CD38114F9E73D7D9'
New-Item -ItemType Directory -Force -Path "$PSScriptRoot/godot/art" | Out-Null
Copy-Item -LiteralPath $font -Destination "$PSScriptRoot/godot/art/NotoSansSC.ttf" -Force
$engine = Get-TrainingArchive 'windows-binary.zip' "$base/Godot_v4.5.1-stable_win64.exe.zip" 'defccc78669e644861b4247626b01ae362cd9f23975edf19c8bfd2eb1f6a1783'
$bindings = Get-TrainingArchive 'godot-cpp.zip' "https://codeload.github.com/godotengine/godot-cpp/zip/$commit" '579af30c5f62c1084edb28216788188227d80a583f0114463699ac4edd22140f'
$templates = Get-TrainingArchive 'Godot_v4.5.1-stable_export_templates.tpz' "$base/Godot_v4.5.1-stable_export_templates.tpz" '1998af37f1387684e2c211cdb483daf492fc64dc6b12096bddcdca25b6910c86'
if (-not (Test-Path "$tools\godot-cpp")) {
    & tar.exe -xf $bindings -C $tools
    if ($LASTEXITCODE) { throw 'Cannot extract godot-cpp' }
    Rename-Item -LiteralPath "$tools\godot-cpp-$commit" -NewName godot-cpp
}
if (-not (Test-Path "$tools\standalone\Godot_v4.5.1-stable_win64_console.exe")) {
    Expand-Archive -LiteralPath $engine -DestinationPath "$tools\standalone"
}
New-Item -ItemType File -Path "$tools\standalone\_sc_" -Force | Out-Null
$dest = "$tools\standalone\editor_data\export_templates\4.5.1.stable"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($templates)
try {
    foreach ($name in 'version.txt','android_debug.apk','android_release.apk','windows_debug_x86_64.exe',
        'windows_debug_x86_64_console.exe','windows_release_x86_64.exe','windows_release_x86_64_console.exe') {
        $entry = $zip.GetEntry("templates/$name")
        $file = Join-Path $dest $name
        if (-not (Test-Path $file)) { [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $file) }
    }
} finally {
    $zip.Dispose()
}
