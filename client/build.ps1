param(
    [ValidateSet('win64', 'arm64-v8a', 'x86_64', 'all')][string]$Platform = 'all',
    [string]$Sdk = "$env:LOCALAPPDATA\Android\Sdk",
    [string]$NdkVersion = '28.2.13676358',
    [string]$LlvmBin = "$PSScriptRoot\..\build\p1-tools\llvm-mingw-20261202-ucrt-x86_64\bin",
    [int]$Jobs = 4,
    [switch]$BindingsOnly
)
$ErrorActionPreference = 'Stop'
$tools = [IO.Path]::GetFullPath("$PSScriptRoot\..\build\p1-godot")
$cmake = "$Sdk\cmake\3.22.1\bin"
$python = (Get-Command python.exe -ErrorAction Stop).Source
$targets = if ($Platform -eq 'all') { 'win64', 'arm64-v8a', 'x86_64' } else { $Platform }
$oldPath = $env:PATH
try {
    foreach ($arch in $targets) {
        $out = "$tools\build-$arch"
        $flags = @('-G', 'Ninja', "-DCMAKE_MAKE_PROGRAM=$cmake\ninja.exe", "-DPython3_EXECUTABLE=$python",
                   '-DCMAKE_BUILD_TYPE=Release', "-DOVERHEAT_BINDINGS_ONLY=$([bool]$BindingsOnly)")
        if ($arch -eq 'win64') {
            $env:PATH = "$LlvmBin;$oldPath"
            $flags += @('-DGODOTCPP_TARGET=template_release', '-DGODOTCPP_USE_HOT_RELOAD=OFF')
            $flags += @("-DCMAKE_C_COMPILER=$LlvmBin\clang.exe", "-DCMAKE_CXX_COMPILER=$LlvmBin\clang++.exe")
        } else {
            $env:PATH = $oldPath
            # The Android preset exports debug APKs. Match the template when changing build type.
            $flags += @('-DGODOTCPP_TARGET=template_debug',
                        "-DCMAKE_TOOLCHAIN_FILE=$Sdk\ndk\$NdkVersion\build\cmake\android.toolchain.cmake",
                        "-DANDROID_ABI=$arch", '-DANDROID_PLATFORM=android-24',
                        '-DANDROID_STL=c++_static', '-DANDROID_SUPPORT_FLEXIBLE_PAGE_SIZES=ON')
        }
        $flags = $flags.Replace('\', '/')
        & "$cmake\cmake.exe" -S $PSScriptRoot -B $out @flags
        if ($LASTEXITCODE) { throw "CMake failed for $arch" }
        $target = if ($BindingsOnly) { 'godot-cpp' } else { 'overheat' }
        & "$cmake\cmake.exe" --build $out --target $target --parallel $Jobs
        if ($LASTEXITCODE) { throw "Build failed for $arch" }
    }
} finally {
    $env:PATH = $oldPath
}
