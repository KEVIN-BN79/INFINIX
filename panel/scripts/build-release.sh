#!/usr/bin/env bash
# Builds the Linux release into ./release (published as assets of the GitHub release "panel").
# Mirrors .github/workflows/release.yml, run inside Docker:
#   bash scripts/build-release.sh            # amd64 + arm64
#   ARCHES="amd64" bash scripts/build-release.sh
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd -W 2>/dev/null || pwd)
ARCHES=${ARCHES:-"amd64 arm64"}
VERSION=$(tr -d '[:space:]' < internal/config/version)
XRAY_VER=$(grep -o 'Xray-core/releases/download/v[0-9.]*' .github/workflows/release.yml | head -1 | sed 's#.*/##')
GO_IMAGE=golang:$(sed -n 's/^go \([0-9]*\.[0-9]*\).*/\1/p' go.mod)
NODE_IMAGE=node:$(tr -d '[:space:]' < .nvmrc)

echo "== frontend ($NODE_IMAGE)"
MSYS_NO_PATHCONV=1 docker run --rm -v "$ROOT:/src" -w /src/frontend "$NODE_IMAGE" \
  bash -c 'npm ci --no-audit --no-fund && npm run build'

rm -rf release && mkdir -p release
for arch in $ARCHES; do
  echo "== $arch ($GO_IMAGE, xray $XRAY_VER)"
  MSYS_NO_PATHCONV=1 docker run --rm -v "$ROOT:/src" -v infinix-gomod:/go/pkg/mod -w /src \
    -e ARCH="$arch" -e XRAY_VER="$XRAY_VER" "$GO_IMAGE" bash -euo pipefail -c '
    apt-get -o Acquire::Retries=5 update -qq && apt-get -o Acquire::Retries=5 install -y -qq unzip xz-utils file >/dev/null
    fetch() { curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 "$@"; }
    case "$ARCH" in amd64) BA=x86-64; XZ=Xray-linux-64.zip ;; arm64) BA=aarch64; XZ=Xray-linux-arm64-v8a.zip ;; *) echo "unsupported $ARCH"; exit 1 ;; esac
    base="https://toolchains.bootlin.com/downloads/releases/toolchains/$BA/tarballs/"
    tb=$(fetch "$base" | grep -oE "${BA}--musl--stable-[^\"]+\.tar\.xz" | sort -r | head -n1)
    mkdir -p /tmp/tc && fetch "$base$tb" | tar -xJ -C /tmp/tc
    export CC=$(find /tmp/tc -name "*-gcc.br_real" -type f -executable | head -n1)
    export CGO_ENABLED=1 GOOS=linux GOARCH=$ARCH
    go build -buildvcs=false -ldflags "-w -s -linkmode external -extldflags -static" -o /tmp/infinix-bin .
    file /tmp/infinix-bin
    w=/tmp/pkg/infinix && rm -rf /tmp/pkg && mkdir -p $w/bin
    cp /tmp/infinix-bin $w/infinix
    cp infinix.service.debian infinix.service.arch infinix.service.rhel infinix.sh $w/
    cd $w/bin
    fetch -o x.zip "https://github.com/XTLS/Xray-core/releases/download/$XRAY_VER/$XZ" && unzip -q x.zip && rm -f x.zip geoip.dat geosite.dat
    mv xray xray-linux-$ARCH
    fetch -o geoip.dat https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geoip.dat
    fetch -o geosite.dat https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geosite.dat
    fetch -o geoip_IR.dat https://github.com/chocolate4u/Iran-v2ray-rules/releases/latest/download/geoip.dat
    fetch -o geosite_IR.dat https://github.com/chocolate4u/Iran-v2ray-rules/releases/latest/download/geosite.dat
    fetch -o geoip_RU.dat https://github.com/runetfreedom/russia-v2ray-rules-dat/releases/latest/download/geoip.dat
    fetch -o geosite_RU.dat https://github.com/runetfreedom/russia-v2ray-rules-dat/releases/latest/download/geosite.dat
    mv_ver=$(curl -sf -o /dev/null -w "%{redirect_url}" https://github.com/mhsanaei/mtg-multi/releases/latest | sed -n "s#.*/releases/tag/##p")
    [ -n "$mv_ver" ] || { echo "no mtg-multi tag"; exit 1; }
    pkg="mtg-multi-${mv_ver#v}-linux-$ARCH"
    fetch "https://github.com/mhsanaei/mtg-multi/releases/download/$mv_ver/$pkg.tar.gz" | tar -xz
    mv "$pkg/mtg-multi" mtg-linux-$ARCH && rm -rf "$pkg"
    cd /tmp/pkg && tar -czf /src/release/infinix-linux-$ARCH.tar.gz infinix
    cd /src/release && sha256sum infinix-linux-$ARCH.tar.gz > infinix-linux-$ARCH.tar.gz.sha256
    chmod 644 infinix-linux-$ARCH.tar.gz*'
done

cp install.sh update.sh infinix.sh infinix.rc infinix.service.debian infinix.service.arch infinix.service.rhel release/
printf '{"tag_name": "v%s"}\n' "$VERSION" > release/latest.json
ls -la release
