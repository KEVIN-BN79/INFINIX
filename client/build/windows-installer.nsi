; INFINIX Client - Windows 10/11 Installer. One file for 64-bit and 32-bit Windows when built with -DINCLUDE_X86
; (tools/build-win.js --with-x86, used by build-release.bat): the right edition is picked at install time.
; Compiled with native makensis:
;   makensis -DVERSION=1.0.0 build/windows-installer.nsi
; Inputs: dist/win-unpacked (x64) [and dist/win-ia32-unpacked (x86) with -DINCLUDE_X86].
; Output: dist/InfinixClient-Setup-<ver>.exe
;
; Updates: installing a new version over an old one KEEPS the user's configs and settings
; (%APPDATA%\INFINIX Client). User data is only removed on uninstall, and only if the user says yes.

Unicode true
SetCompressor lzma
ManifestDPIAware true
ManifestSupportedOS all
RequestExecutionLevel admin

!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!define APPNAME "INFINIX Client"
!define EXENAME "INFINIX Client.exe"
!define PUBLISHER "INFINIX"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\InfinixClient"

!ifndef SRC_X64
  !define SRC_X64 "../dist/win-unpacked"
!endif
!ifndef SRC_X86
  !define SRC_X86 "../dist/win-ia32-unpacked"
!endif
!ifndef OUT_DIR
  !define OUT_DIR "../dist"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "../src/renderer/assets/icon.ico"
!endif

!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

Name "${APPNAME}"
OutFile "${OUT_DIR}\InfinixClient-Setup-${VERSION}.exe"
InstallDir "$PROGRAMFILES64\${APPNAME}"
InstallDirRegKey HKLM "${UNINSTKEY}" "InstallLocation"
BrandingText "${APPNAME} ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "FileDescription" "${APPNAME} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) ${PUBLISHER}"

!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_LANGDLL_ALLLANGUAGES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchAsUser

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Farsi"
!insertmacro MUI_RESERVEFILE_LANGDLL

LangString Need64Bit ${LANG_ENGLISH} "This version of INFINIX Client requires 64-bit Windows 10 or 11."
LangString Need64Bit ${LANG_FARSI} "این نسخه از INFINIX Client به ویندوز ۱۰ یا ۱۱ نسخه ۶۴ بیتی نیاز دارد."
LangString NeedWin10 ${LANG_ENGLISH} "INFINIX Client requires Windows 10 or Windows 11."
LangString NeedWin10 ${LANG_FARSI} "INFINIX Client به ویندوز ۱۰ یا ۱۱ نیاز دارد."
LangString DeleteDataQuestion ${LANG_ENGLISH} "Also delete your configs and settings?"
LangString DeleteDataQuestion ${LANG_FARSI} "کانفیگ‌ها و تنظیمات شما هم پاک شوند؟"

; Stop our app and its cores. The app's own exe names are unique to us; for sing-box/xray/openvpn only the
; copies running from OUR install folder are stopped (other client apps such as v2rayN/Karing are never touched).
!macro StopApp
  ; a WireGuard tunnel service left running by the app would keep routing / blocking traffic
  ${If} ${FileExists} "$INSTDIR\resources\core\wireguard\wireguard.exe"
    nsExec::Exec `"$INSTDIR\resources\core\wireguard\wireguard.exe" /uninstalltunnelservice InfinixWG`
    Pop $0
  ${EndIf}
  nsExec::Exec `"$SYSDIR\taskkill.exe" /F /IM "${EXENAME}" /T`
  Pop $0
  nsExec::Exec `"$SYSDIR\taskkill.exe" /F /IM "InfinixVPN.exe" /T`
  Pop $0
  nsExec::Exec `"$SYSDIR\taskkill.exe" /F /IM "infinix-vpn.exe" /T`
  Pop $0
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-Process sing-box,xray,openvpn,wg -ErrorAction SilentlyContinue | Where-Object { $$_.Path -and $$_.Path.StartsWith('$INSTDIR', [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue"`
  Pop $0
  Sleep 800
!macroend

; User data lives in %APPDATA%\INFINIX Client (Electron userData = productName). Older builds used other folders.
!macro RemoveLegacyData
  RMDir /r "$APPDATA\infinix-vpn"
  RMDir /r "$LOCALAPPDATA\infinix-vpn"
  RMDir /r "$APPDATA\InfinixVPN"
  RMDir /r "$LOCALAPPDATA\InfinixVPN"
!macroend

!macro ResetProxy
  ; the app turns the per-user proxy off on quit; this covers a crash before uninstall
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "ProxyEnable" 0
  DeleteRegValue HKCU "Software\Policies\Google\Chrome" "WebRtcIPHandlingPolicy"
  DeleteRegValue HKCU "Software\Policies\Microsoft\Edge" "WebRtcIPHandlingPolicy"
!macroend

Function .onInit
  !insertmacro MUI_LANGDLL_DISPLAY
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_OK|MB_ICONSTOP "$(NeedWin10)"
    Abort
  ${EndIf}
  ${If} ${RunningX64}
    SetRegView 64
    StrCpy $INSTDIR "$PROGRAMFILES64\${APPNAME}"
  ${Else}
    !ifdef INCLUDE_X86
      SetRegView 32
      StrCpy $INSTDIR "$PROGRAMFILES\${APPNAME}"
    !else
      MessageBox MB_OK|MB_ICONSTOP "$(Need64Bit)"
      Abort
    !endif
  ${EndIf}
  ; Update in place: reuse the folder of an existing installation
  ReadRegStr $0 HKLM "${UNINSTKEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
FunctionEnd

; Start the app un-elevated (as the logged-in user), not with the installer's admin token
Function LaunchAsUser
  Exec '"$WINDIR\explorer.exe" "$INSTDIR\${EXENAME}"'
FunctionEnd

Section "Install"
  SetShellVarContext all
  !insertmacro StopApp
  ; A force-stopped app can't restore the system proxy itself: if our app had it on (marker present),
  ; turn it off here so the user keeps internet access. A proxy the user set up themselves is left alone.
  ; User configs/settings in %APPDATA% are deliberately NOT touched (updates keep them).
  SetShellVarContext current
  ${If} ${FileExists} "$APPDATA\${APPNAME}\run\proxy_enabled.marker"
    !insertmacro ResetProxy
    Delete "$APPDATA\${APPNAME}\run\proxy_enabled.marker"
  ${EndIf}
  SetShellVarContext all

  ; Clean previous program files only (never user data)
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\core"
  RMDir /r "$INSTDIR\locales"

  ${If} ${RunningX64}
    DetailPrint "Installing 64-bit (x64) Edition for Windows 10/11..."
    SetOutPath "$INSTDIR"
    File /r "${SRC_X64}\*.*"
  !ifdef INCLUDE_X86
  ${Else}
    DetailPrint "Installing 32-bit (x86) Edition for Windows 10..."
    SetOutPath "$INSTDIR"
    File /r "${SRC_X86}\*.*"
  !endif
  ${EndIf}

  WriteUninstaller "$INSTDIR\Uninstall ${APPNAME}.exe"

  CreateShortCut "$SMPROGRAMS\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0
  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXENAME}" "" "$INSTDIR\${EXENAME}" 0

  WriteRegStr HKLM "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr HKLM "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\${EXENAME},0"
  WriteRegStr HKLM "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Uninstall ${APPNAME}.exe"'
  WriteRegStr HKLM "${UNINSTKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${APPNAME}.exe" /S'
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKLM "${UNINSTKEY}" "NoRepair" 1
  ; Updates replace the exe at the same path: make Explorer / the taskbar drop cached icons of the old one
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, p 0, p 0)'
  nsExec::Exec `"$SYSDIR\ie4uinit.exe" -show`
  Pop $0

  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKLM "${UNINSTKEY}" "EstimatedSize" "$0"
SectionEnd

Function un.onInit
  ${If} ${RunningX64}
    SetRegView 64
  ${Else}
    SetRegView 32
  ${EndIf}
  !insertmacro MUI_UNGETLANGUAGE
FunctionEnd

Section "Uninstall"
  SetShellVarContext all
  !insertmacro StopApp
  !insertmacro ResetProxy
  ; Configs are kept unless the user explicitly asks to delete them (silent uninstall keeps them)
  ${IfNot} ${Silent}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(DeleteDataQuestion)" IDNO keep_user_data
    SetShellVarContext current
    !insertmacro RemoveLegacyData
    RMDir /r "$APPDATA\${APPNAME}"
    RMDir /r "$LOCALAPPDATA\${APPNAME}"
    keep_user_data:
  ${EndIf}
  SetShellVarContext all
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTKEY}"
SectionEnd
