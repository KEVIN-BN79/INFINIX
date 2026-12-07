# Builds a slim, 16 KB-page-aligned sing-box for the Android app from the official source and installs it as
# android/app/src/main/jniLibs/<abi>/libsingbox.so (run as a child process by CoreEngine).
#
# Why not the official release binary: it is linked with 4 KB pages (Google Play requires 16 KB for targetSdk 35+,
# and 16 KB-page phones can't run it) and carries features this app never uses (Naive/Cronet, Tailscale,
# Cloudflared, gVisor, WireGuard, OpenVPN, ACME, DHCP…) — ~80 MB per ABI instead of ~25 MB.
#
# Needs: Go (https://go.dev/dl, checksum-verified) and the Android NDK r28+ (16 KB is its default; the flag below
# makes it explicit). The source comes from the Go module proxy, verified against sum.golang.org.
#
# usage: powershell -File tools/build-android-singbox.ps1 -Go C:\gotool\go\bin\go.exe -Ndk C:\ndk\android-ndk-r30
param(
  [Parameter(Mandatory = $true)][string]$Go,
  [Parameter(Mandatory = $true)][string]$Ndk,
  [string]$Version = 'v1.14.4',
  [string]$Tags = 'with_quic,with_utls,badlinkname,tfogo_checklinkname0',
  [string]$Work = "$env:TEMP\singbox-build"
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$env:GOTOOLCHAIN = 'local'
$env:GOFLAGS = '-mod=mod'
$env:GOPATH = Join-Path $Work 'gopath'
$env:GOMODCACHE = Join-Path $env:GOPATH 'pkg\mod'
New-Item -ItemType Directory -Force $Work | Out-Null

# 1) verified source
Push-Location $Work
$mod = & $Go mod download -json "github.com/sagernet/sing-box@$Version" | ConvertFrom-Json
Pop-Location
if ($mod.Error) { throw $mod.Error }
$src = Join-Path $Work "sing-box-$Version"
if (Test-Path $src) { Remove-Item $src -Recurse -Force }
Copy-Item $mod.Dir $src -Recurse
attrib -r "$src\*" /s | Out-Null
Write-Host "source $($mod.Version) $($mod.Sum)"

$ldShared = (Get-Content (Join-Path $src 'release\LDFLAGS') -Raw).Trim()
$ldflags = "-X 'github.com/sagernet/sing-box/constant.Version=$($Version.TrimStart('v'))' $ldShared -s -w -buildid= -extldflags=-Wl,-z,max-page-size=16384"
$bin = Join-Path $Ndk 'toolchains\llvm\prebuilt\windows-x86_64\bin'
$api = 30   # = minSdk
$targets = @(
  @{ abi = 'arm64-v8a';   goarch = 'arm64'; cc = "aarch64-linux-android$api-clang.cmd" },
  @{ abi = 'armeabi-v7a'; goarch = 'arm';   cc = "armv7a-linux-androideabi$api-clang.cmd"; goarm = '7' },
  @{ abi = 'x86_64';      goarch = 'amd64'; cc = "x86_64-linux-android$api-clang.cmd" }
)
foreach ($t in $targets) {
  $env:GOOS = 'android'
  $env:GOARCH = $t.goarch
  $env:CGO_ENABLED = '1'
  $env:CC = Join-Path $bin $t.cc
  if ($t.goarm) { $env:GOARM = $t.goarm } else { Remove-Item Env:GOARM -ErrorAction SilentlyContinue }
  $outDir = Join-Path $root "android\app\src\main\jniLibs\$($t.abi)"
  New-Item -ItemType Directory -Force $outDir | Out-Null
  $out = Join-Path $outDir 'libsingbox.so'
  Push-Location $src
  & $Go build -trimpath -tags $Tags -ldflags $ldflags -o $out ./cmd/sing-box
  $code = $LASTEXITCODE
  Pop-Location
  if ($code -ne 0) { throw "go build failed for $($t.abi)" }
  Write-Host ("{0}: {1:N1} MB" -f $t.abi, ((Get-Item $out).Length / 1MB))
}
