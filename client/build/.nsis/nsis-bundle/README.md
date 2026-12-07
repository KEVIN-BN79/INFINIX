# NSIS Cross-Platform Bundle

This bundle contains NSIS (Nullsoft Scriptable Install System) binaries for multiple platforms.

## Contents

- **Windows**: `windows/makensis.exe` (compiled from source via Docker + MinGW-w64)
- **Linux**: `linux/x64/makensis` and `linux/arm64/makensis` (native ELF binaries, compiled from source)
- **macOS**: `mac/makensis` (native Mach-O binary, compiled from source)
- **Elevate**: `elevate.exe` (Windows privilege elevation utility, compiled from source)
- **NSIS Data**: `windows/` (Contrib, Include, Plugins, Stubs)
- **Universal Wrapper**: `makensis` (auto-detects platform, sets `NSISDIR`) [.cmd and .ps1 versions for Windows]
- **Licenses**: `LICENSE` (NSIS, including its own plugins) and `LICENSES/` (each community plugin and elevate.exe; see `LICENSES/README.md`)

## Quick Start

### Option 1: Use Universal Wrapper (Recommended)

The wrapper automatically detects your platform and sets `NSISDIR`:

```bash
# Linux/macOS/Git Bash
./makensis your-script.nsi

# Windows CMD
makensis.cmd your-script.nsi

# Windows PowerShell
.\makensis.ps1 your-script.nsi
```

### Option 2: Use Platform-Specific Binary

```bash
# Set NSISDIR manually
export NSISDIR="$(pwd)/windows"

# Run platform-specific binary
./windows/makensis.exe your-script.nsi  # Windows
./linux/x64/makensis your-script.nsi     # Linux x64
./linux/arm64/makensis your-script.nsi   # Linux arm64
./mac/makensis your-script.nsi           # macOS
```

## Logging

NSIS is published as two bundles that differ only in `makensis` and the stubs:

- `nsis-bundle-<version>.tar.gz` (default): built with `NSIS_CONFIG_LOG=no`
- `nsis-bundle-<version>-log.tar.gz`: built with `NSIS_CONFIG_LOG=yes`, so scripts can use `LogSet` / `LogText`

The `Logging:` line of `VERSION.txt` says which bundle this is.

## Version Information

- NSIS Version: 3.13
- Branch/Tag: v313
- Build Date: 2026-10-28T21:31:15Z

## Included Plugins

This bundle includes 10 additional community plugins:

1. INetC - HTTP/HTTPS download plugin
2. StdUtils - Standard utilities (strings, math, system)
3. SpiderBanner - Animated splash/banner
4. NsProcess - Process management (list, kill)
5. UAC - User Account Control elevation
6. WinShell - Shell integration (file associations, shortcuts)
7. EmbedHTML - Embed HTML pages in installer
8. Nsisunz - ZIP extraction (ANSI)
9. NSISunzU - ZIP extraction (Unicode)
10. nsis7z - 7-Zip extraction

## Environment Variables

- **NSISDIR**: Path to NSIS data directory (auto-set by wrapper)
- Set manually if needed: `export NSISDIR=/path/to/windows`

## More Information

- NSIS Documentation: https://nsis.sourceforge.io/Docs/
- Plugin Repository: https://nsis.sourceforge.io/Category:Plugins
