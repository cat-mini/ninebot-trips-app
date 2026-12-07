# 安装 debug APK 到已连接手机
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$apk = Join-Path $root 'ninebot-trips-debug.apk'
if (-not (Test-Path $apk)) {
  $apk = Join-Path $root 'android\app\build\outputs\apk\debug\app-debug.apk'
}
$adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
if (-not (Test-Path $adb)) { throw "adb not found: $adb" }
& $adb devices -l
& $adb install -r $apk
Write-Host "installed: $apk"
