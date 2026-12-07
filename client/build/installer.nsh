; electron-builder NSIS hooks. Updates must KEEP user configs/settings (%APPDATA%\INFINIX Client):
; nothing here deletes user data on install.

; Runs on uninstall: make sure the Windows system proxy is not left pointing at the
; (now removed) local core, and drop the per-user WebRTC policies the app adds while connected.
; User data is kept (the user can delete %APPDATA%\INFINIX Client manually).
!macro customUnInstall
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "ProxyEnable" 0
  DeleteRegValue HKCU "Software\Policies\Google\Chrome" "WebRtcIPHandlingPolicy"
  DeleteRegValue HKCU "Software\Policies\Microsoft\Edge" "WebRtcIPHandlingPolicy"
!macroend

!macro customInstall
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Internet Settings" "ProxyEnable" 0
!macroend
