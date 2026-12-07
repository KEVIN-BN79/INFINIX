# Builds the official OpenVPN 2.6 client for the Android app from source and installs it as
# android/app/src/main/jniLibs/<abi>/libovpnexec.so (an executable run from nativeLibraryDir by OpenVpnEngine.kt,
# same pattern as libsingbox.so; packaged with useLegacyPackaging = true).
#
# Why: the previous engine (io.github.tim06:openvpn, an OpenVPN3 JNI wrapper whose source is gone) ships a
# libovpn3.so linked with 4 KB pages; Google Play requires 16 KB page alignment (targetSdk 35+).
#
# Built with: OpenVPN 2.6.x (TARGET_ANDROID: tun fd / routes / DNS / socket protect go over the management unix
# socket, see doc/android.txt), mbed TLS 3.6 LTS, LZ4, LZO. Compiled directly with the NDK clang (no autotools,
# cmake or shell needed on Windows); config.h is tools/android-openvpn/config.h.
# Every download is checked against a pinned SHA-256 (OpenVPN's tarball hash was cross-checked between
# github.com/OpenVPN/openvpn releases and swupdate.openvpn.org; mbed TLS / LZ4 against their published sha256 files).
#
# License: OpenVPN is GPLv2 (with the OpenSSL linking exception), mbed TLS Apache-2.0, LZ4 (lib) BSD-2, LZO GPLv2+.
# The app ships the unmodified official sources compiled as a separate executable; see docs/HANDOFF_FA.md.
#
# usage: powershell -File tools/build-android-openvpn.ps1 -Ndk C:\ndk\android-ndk-r30 [-Abis arm64-v8a,x86_64]
param(
  [Parameter(Mandatory = $true)][string]$Ndk,
  [string[]]$Abis = @('arm64-v8a', 'armeabi-v7a', 'x86_64'),
  [string]$Work = 'C:\ovpnbuild',
  [int]$Jobs = [Environment]::ProcessorCount,
  [switch]$Clean
)
$ErrorActionPreference = 'Stop'
$Abis = @($Abis | ForEach-Object { $_ -split ',' } | Where-Object { $_ })   # "-File" passes "a,b" as one string
$root = Split-Path -Parent $PSScriptRoot
$api = 30   # = minSdk

$ovpnVer = '2.6.23'
$sources = @(
  @{ name = "openvpn-$ovpnVer"; file = "openvpn-$ovpnVer.tar.gz"
     url = "https://github.com/OpenVPN/openvpn/releases/download/v$ovpnVer/openvpn-$ovpnVer.tar.gz"
     sha = '4041c709162bec1325abf5aa8cf27a255cc477c634b15ee310411c701fc40a96' },
  @{ name = 'mbedtls-3.6.8'; file = 'mbedtls-3.6.8.tar.bz2'
     url = 'https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-3.6.8/mbedtls-3.6.8.tar.bz2'
     sha = 'bc54b818e87f49c0b3281dd85d24adaede0e63b4e822e3fbd49c005a38b9595b' },
  @{ name = 'lz4-1.10.0'; file = 'lz4-1.10.0.tar.gz'
     url = 'https://github.com/lz4/lz4/releases/download/v1.10.0/lz4-1.10.0.tar.gz'
     sha = '537512904744b35e232912055ccf8ec66d768639ff3abe5788d90d792ec5f48b' },
  @{ name = 'lzo-2.10'; file = 'lzo-2.10.tar.gz'
     url = 'https://www.oberhumer.com/opensource/lzo/download/lzo-2.10.tar.gz'
     sha = 'c0f892943208266f9b6543b3ae308fab6284c5c90e627931446fb49b4221a072' }
)

# 1) verified sources
$dl = Join-Path $Work 'dl'; $srcRoot = Join-Path $Work 'src'
New-Item -ItemType Directory -Force $dl, $srcRoot | Out-Null
foreach ($s in $sources) {
  $f = Join-Path $dl $s.file
  if (-not (Test-Path $f)) { & curl.exe -fsSL -o $f $s.url; if ($LASTEXITCODE -ne 0) { throw "download failed: $($s.url)" } }
  $h = (Get-FileHash $f -Algorithm SHA256).Hash.ToLower()
  if ($h -ne $s.sha) { Remove-Item $f; throw "SHA-256 mismatch for $($s.file): $h" }
  $d = Join-Path $srcRoot $s.name
  if ($Clean -and (Test-Path $d)) { Remove-Item $d -Recurse -Force }
  if (-not (Test-Path $d)) { tar -xf $f -C $srcRoot; if ($LASTEXITCODE -ne 0) { throw "extract failed: $f" } }
  Write-Host "ok $($s.file) $h"
}
$ovpn = Join-Path $srcRoot "openvpn-$ovpnVer"
$mbed = Join-Path $srcRoot 'mbedtls-3.6.8'
$lz4 = Join-Path $srcRoot 'lz4-1.10.0'
$lzo = Join-Path $srcRoot 'lzo-2.10'
$cfgDir = Join-Path $PSScriptRoot 'android-openvpn'

$bin = Join-Path $Ndk 'toolchains\llvm\prebuilt\windows-x86_64\bin'
$clang = Join-Path $bin 'clang.exe'
$triples = @{ 'arm64-v8a' = 'aarch64-linux-android'; 'armeabi-v7a' = 'armv7a-linux-androideabi'; 'x86_64' = 'x86_64-linux-android' }

# Runs clang over many files, $Jobs at a time.
function Invoke-Compile($items) {
  $running = New-Object System.Collections.ArrayList
  $failed = @()
  $queue = [System.Collections.Queue]::new($items)
  while ($queue.Count -gt 0 -or $running.Count -gt 0) {
    while ($queue.Count -gt 0 -and $running.Count -lt $Jobs) {
      $it = $queue.Dequeue()
      $psi = New-Object System.Diagnostics.ProcessStartInfo $clang
      $psi.Arguments = (($it.args | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }) -join ' ')
      $psi.UseShellExecute = $false; $psi.RedirectStandardError = $true; $psi.RedirectStandardOutput = $true
      $p = [System.Diagnostics.Process]::Start($psi)
      [void]$running.Add(@{ p = $p; it = $it; err = $p.StandardError.ReadToEndAsync() })
    }
    Start-Sleep -Milliseconds 40
    foreach ($r in @($running)) {
      if ($r.p.HasExited) {
        $running.Remove($r)
        if ($r.p.ExitCode -ne 0) { $failed += $r.it.src; Write-Host "FAILED $($r.it.src)`n$($r.err.Result)" -ForegroundColor Red }
      }
    }
  }
  if ($failed.Count) { throw "$($failed.Count) file(s) failed to compile" }
}

$common = @('-O2', '-fPIE', '-fstack-protector-strong', '-D_FORTIFY_SOURCE=2', '-ffunction-sections', '-fdata-sections',
  '-fno-strict-aliasing', '-w', "-ffile-prefix-map=$Work=.")

foreach ($abi in $Abis) {
  $triple = $triples[$abi]; if (-not $triple) { throw "unknown ABI $abi" }
  $target = "--target=$triple$api"
  $obj = Join-Path $Work "obj\$abi"
  if ($Clean -and (Test-Path $obj)) { Remove-Item $obj -Recurse -Force }
  $items = @()
  $add = {
    param($files, $sub, $flags)
    $od = Join-Path $obj $sub; New-Item -ItemType Directory -Force $od | Out-Null
    foreach ($f in $files) {
      $o = Join-Path $od ($f.BaseName + '.o')
      if ((Test-Path $o) -and ((Get-Item $o).LastWriteTime -gt $f.LastWriteTime)) { continue }
      $script:items += @{ src = $f.FullName; args = @($target) + $common + $flags + @('-c', $f.FullName, '-o', $o) }
    }
  }
  $script:items = @()
  & $add (Get-ChildItem "$mbed\library\*.c") 'mbedtls' @("-I$mbed\include", "-I$mbed\library")
  & $add (Get-ChildItem "$lz4\lib\lz4.c") 'lz4' @()
  & $add (Get-ChildItem "$lzo\src\*.c") 'lzo' @("-I$lzo\include", "-I$lzo\src")
  $ovpnDefs = @('-DHAVE_CONFIG_H', "-DTARGET_ALIAS=`"$triple`"", '-DOPENVPN_VERSION_MAJOR=2', '-DOPENVPN_VERSION_MINOR=6',
    "-DOPENVPN_VERSION_PATCH=`".$($ovpnVer.Split('.')[2])`"", "-DOVPN_VERSION_STRING=`"$ovpnVer`"",
    "-I$cfgDir", "-I$ovpn\include", "-I$ovpn\src\compat", "-I$mbed\include", "-I$lz4\lib", "-I$lzo\include", '-std=gnu11')
  & $add (Get-ChildItem "$ovpn\src\openvpn\*.c") 'openvpn' $ovpnDefs
  & $add (Get-ChildItem "$ovpn\src\compat\*.c") 'compat' $ovpnDefs
  Write-Host "$abi`: compiling $($script:items.Count) files"
  Invoke-Compile $script:items

  $outDir = Join-Path $root "android\app\src\main\jniLibs\$abi"
  New-Item -ItemType Directory -Force $outDir | Out-Null
  $out = Join-Path $outDir 'libovpnexec.so'
  $objs = Get-ChildItem $obj -Recurse -Filter *.o | ForEach-Object FullName
  $rsp = Join-Path $obj 'link.rsp'
  ($objs | ForEach-Object { '"' + ($_ -replace '\\', '/') + '"' }) -join "`n" | Set-Content -Encoding ascii $rsp
  $ldflags = @('-fPIE', '-pie', '-s', '-Wl,--gc-sections', '-Wl,-z,max-page-size=16384', '-Wl,-z,relro', '-Wl,-z,now',
    '-Wl,--build-id=none', '-Wl,--hash-style=gnu')
  & $clang $target @ldflags "@$rsp" -o $out -llog
  if ($LASTEXITCODE -ne 0) { throw "link failed for $abi" }
  Write-Host ("{0}: {1:N2} MB -> {2}" -f $abi, ((Get-Item $out).Length / 1MB), $out)
}
