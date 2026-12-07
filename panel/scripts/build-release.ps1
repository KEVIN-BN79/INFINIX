# Windows wrapper: runs build-release.sh in Git Bash, logging to release-build.log.
$env:TMP = 'E:\tmp-deploy'; $env:TEMP = 'E:\tmp-deploy'
New-Item -ItemType Directory -Force $env:TMP | Out-Null
Set-Location (Split-Path $PSScriptRoot -Parent)
& 'C:\Program Files\Git\bin\bash.exe' scripts/build-release.sh 2>&1 | Tee-Object -FilePath release-build.log
"exit code: $LASTEXITCODE"
