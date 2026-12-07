# Downloads official Android Client core AARs into android/app/libs/ with SHA-256 verification.
$ErrorActionPreference = 'Stop'

$LibsDir = Join-Path $PSScriptRoot '..\app\libs'
New-Item -ItemType Directory -Force $LibsDir | Out-Null

Write-Host '[INFINIX Android] Fetching latest official sing-box libbox AAR metadata...'
$sbRelease = Invoke-RestMethod -Uri 'https://api.github.com/repos/SagerNet/sing-box/releases/latest' -Headers @{ 'User-Agent' = 'InfinixClient-Android-Builder' }
$libboxAsset = $sbRelease.assets | Where-Object { $_.name -match 'libbox.*android.*\.aar$' -or $_.name -eq 'libbox.aar' } | Select-Object -First 1

if ($libboxAsset) {
    $dest = Join-Path $LibsDir 'libbox.aar'
    Write-Host "Downloading $($libboxAsset.name) -> $dest"
    Invoke-WebRequest -Uri $libboxAsset.browser_download_url -OutFile $dest
    if ($libboxAsset.digest -and $libboxAsset.digest -match '^sha256:([a-fA-F0-9]{64})$') {
        $expected = $Matches[1].ToLower()
        $actual = (Get-FileHash -Path $dest -Algorithm SHA256).Hash.ToLower()
        if ($actual -ne $expected) {
            Remove-Item -Force $dest
            throw "SHA-256 mismatch for libbox.aar! Expected $expected, got $actual"
        }
        Write-Host "[OK] libbox.aar SHA-256 verified ($actual)"
    }
} else {
    Write-Warning 'No prebuilt libbox.aar asset found in latest sing-box release; build via `gomobile` or place libbox.aar in android/app/libs/.'
}

Write-Host '[INFINIX Android] Fetching latest official AndroidLibXrayLite release...'
$xrayRelease = Invoke-RestMethod -Uri 'https://api.github.com/repos/2dust/AndroidLibXrayLite/releases/latest' -Headers @{ 'User-Agent' = 'InfinixClient-Android-Builder' }
$xrayAsset = $xrayRelease.assets | Where-Object { $_.name -match '\.aar$' } | Select-Object -First 1
if ($xrayAsset) {
    $destX = Join-Path $LibsDir 'libv2ray.aar'
    Write-Host "Downloading $($xrayAsset.name) -> $destX"
    Invoke-WebRequest -Uri $xrayAsset.browser_download_url -OutFile $destX
    if ($xrayAsset.digest -and $xrayAsset.digest -match '^sha256:([a-fA-F0-9]{64})$') {
        $expected = $Matches[1].ToLower()
        $actual = (Get-FileHash -Path $destX -Algorithm SHA256).Hash.ToLower()
        if ($actual -ne $expected) {
            Remove-Item -Force $destX
            throw "SHA-256 mismatch for libv2ray.aar! Expected $expected, got $actual"
        }
        Write-Host "[OK] libv2ray.aar SHA-256 verified ($actual)"
    }
}

Write-Host '[INFINIX Android] Fetching latest official hev-socks5-tunnel AAR...'
$hevRelease = Invoke-RestMethod -Uri 'https://api.github.com/repos/heiher/hev-socks5-tunnel/releases/latest' -Headers @{ 'User-Agent' = 'InfinixClient-Android-Builder' }
$hevAsset = $hevRelease.assets | Where-Object { $_.name -eq 'hev-socks5-tunnel.aar' } | Select-Object -First 1
if ($hevAsset) {
    $destH = Join-Path $LibsDir 'hev-socks5-tunnel.aar'
    Write-Host "Downloading $($hevAsset.name) -> $destH"
    Invoke-WebRequest -Uri $hevAsset.browser_download_url -OutFile $destH
    if ($hevAsset.digest -and $hevAsset.digest -match '^sha256:([a-fA-F0-9]{64})$') {
        $expected = $Matches[1].ToLower()
        $actual = (Get-FileHash -Path $destH -Algorithm SHA256).Hash.ToLower()
        if ($actual -ne $expected) {
            Remove-Item -Force $destH
            throw "SHA-256 mismatch for hev-socks5-tunnel.aar! Expected $expected, got $actual"
        }
        Write-Host "[OK] hev-socks5-tunnel.aar SHA-256 verified ($actual)"
    }
}

Write-Host '[INFINIX Android] Done. Open android/ in Android Studio or run ./gradlew assembleRelease.'
