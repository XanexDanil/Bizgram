<#
.SYNOPSIS
  Windows 11 (x64) dependency setup for tg-custom-client:
  1. Downloads latest sing-box (windows-amd64) to src-tauri/binaries/sing-box-x86_64-pc-windows-msvc.exe
  2. Clones vcpkg + tdlib/td and builds tdjson.dll (Release, x64)
  3. Copies tdjson.dll and its OpenSSL/zlib DLLs to src-tauri/binaries/
#>

$ErrorActionPreference = "Stop"

$ProjectRoot = Get-Location
$BinariesDir = Join-Path $ProjectRoot "src-tauri\binaries"
$BuildWorkDir = Join-Path $ProjectRoot "_deps_build"

New-Item -ItemType Directory -Force -Path $BinariesDir | Out-Null
New-Item -ItemType Directory -Force -Path $BuildWorkDir | Out-Null

function Require-Command($Name, $Hint) {
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        Write-Host "[ERROR] Command '$Name' not found. $Hint" -ForegroundColor Red
        exit 1
    }
}

Write-Host "=== 1. Checking required tools ===" -ForegroundColor Cyan
Require-Command "git" "Install with: winget install Git.Git"
Require-Command "cmake" "Install with: winget install Kitware.CMake (add CMake to PATH)"
Require-Command "gperf" "Install gperf (e.g. scoop install gperf) and add it to PATH"

Write-Host "=== 2. Downloading sing-box (Windows x64) ===" -ForegroundColor Cyan
$Release = Invoke-RestMethod -Uri "https://api.github.com/repos/SagerNet/sing-box/releases/latest"
$Asset = $Release.assets | Where-Object { $_.name -like "*windows-amd64.zip" } | Select-Object -First 1

if (-not $Asset) {
    throw "Could not find windows-amd64.zip in latest sing-box release."
}

$SingBoxZip = Join-Path $BuildWorkDir $Asset.name
$SingBoxExtract = Join-Path $BuildWorkDir "sing-box-extracted"
Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $SingBoxZip

if (Test-Path $SingBoxExtract) { Remove-Item -Recurse -Force $SingBoxExtract }
Expand-Archive -Path $SingBoxZip -DestinationPath $SingBoxExtract -Force

$SingBoxExe = Get-ChildItem -Path $SingBoxExtract -Recurse -Filter "sing-box.exe" | Select-Object -First 1
if (-not $SingBoxExe) {
    throw "sing-box.exe was not found inside the downloaded archive."
}

$SingBoxTarget = Join-Path $BinariesDir "sing-box-x86_64-pc-windows-msvc.exe"
Copy-Item -Path $SingBoxExe.FullName -Destination $SingBoxTarget -Force
Write-Host "[OK] sing-box saved to: $SingBoxTarget" -ForegroundColor Green

Write-Host "=== 3. Setting up vcpkg (OpenSSL, zlib) ===" -ForegroundColor Cyan
$VcpkgDir = Join-Path $BuildWorkDir "vcpkg"
if (-not (Test-Path $VcpkgDir)) {
    git clone https://github.com/microsoft/vcpkg.git $VcpkgDir
}
if (-not (Test-Path (Join-Path $VcpkgDir "vcpkg.exe"))) {
    & (Join-Path $VcpkgDir "bootstrap-vcpkg.bat") -disableMetrics
}

$VcpkgExe = Join-Path $VcpkgDir "vcpkg.exe"
& $VcpkgExe install openssl:x64-windows zlib:x64-windows

Write-Host "=== 4. Cloning and building TDLib (tdjson.dll, Release x64) ===" -ForegroundColor Cyan
Write-Host "Note: TDLib compilation may take 20-40 minutes." -ForegroundColor Yellow

$TdDir = Join-Path $BuildWorkDir "td"
if (-not (Test-Path $TdDir)) {
    git clone --depth 1 https://github.com/tdlib/td.git $TdDir
}

$TdBuildDir = Join-Path $TdDir "build"
New-Item -ItemType Directory -Force -Path $TdBuildDir | Out-Null

$ToolchainFile = Join-Path $VcpkgDir "scripts\buildsystems\vcpkg.cmake"
Push-Location $TdBuildDir
try {
    cmake -A x64 `
        -DCMAKE_TOOLCHAIN_FILE="$ToolchainFile" `
        -DVCPKG_TARGET_TRIPLET=x64-windows `
        ..
    cmake --build . --config Release --target tdjson -j $env:NUMBER_OF_PROCESSORS
} finally {
    Pop-Location
}

Write-Host "=== 5. Copying tdjson.dll and dependency DLLs ===" -ForegroundColor Cyan
$BuiltDll = Get-ChildItem -Path $TdBuildDir -Recurse -Filter "tdjson.dll" | Where-Object { $_.FullName -match "\\Release\\" } | Select-Object -First 1
if (-not $BuiltDll) {
    throw "Built tdjson.dll was not found in $TdBuildDir"
}

Copy-Item -Path $BuiltDll.FullName -Destination (Join-Path $BinariesDir "tdjson.dll") -Force

$VcpkgBinDir = Join-Path $VcpkgDir "installed\x64-windows\bin"
if (Test-Path $VcpkgBinDir) {
    Get-ChildItem -Path $VcpkgBinDir -Filter "*.dll" | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination (Join-Path $BinariesDir $_.Name) -Force
    }
}

Write-Host ""
Write-Host "Done! All binaries are placed in $BinariesDir" -ForegroundColor Green
Write-Host "Next steps in project root:" -ForegroundColor Cyan
Write-Host "  npm install"
Write-Host "  npm run tauri dev"
