# Use on a clean release runner with no existing Opensky session.
param([Parameter(Mandatory)][string]$Root)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $Root 'Opensky.exe'
$expected = Join-Path $Root 'resources\app.asar.unpacked\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node'
if (Get-Process -Name Opensky -ErrorAction SilentlyContinue) {
  throw 'An existing Opensky instance would intercept this startup test.'
}

$profileDir = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString())
$started = Get-Date
$proc = Start-Process -FilePath $exe -ArgumentList "--user-data-dir=""$profileDir""" -PassThru
try {
  # An Electron startup error can leave a process sitting in a modal dialog.
  # Require the native module from this package, not just a live process.
  $loaded = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 1
    $proc.Refresh()
    if ($proc.HasExited) { throw "Opensky exited on launch ($($proc.ExitCode))" }
    if ($expected -in @($proc.Modules | ForEach-Object { $_.FileName })) {
      $loaded = $true
      break
    }
  }
  if (!$loaded) { throw "Opensky did not load $expected" }
  Start-Sleep -Seconds 3
  if ($proc.HasExited) { throw "Opensky exited after loading Koffi" }
  Write-Host "Opensky launched and loaded $expected"
  $blocks = Get-WinEvent -FilterHashtable @{
    LogName = 'Microsoft-Windows-CodeIntegrity/Operational'
    Id = 3077
    StartTime = $started
  } -ErrorAction SilentlyContinue | Where-Object { $_.Message -match 'Opensky|koffi\.node|dxcompiler\.dll' }
  if ($blocks) { throw 'Code Integrity blocked an Opensky component during launch.' }
} finally {
  if (!$proc.HasExited) { $proc.Kill($true) }
  $proc.WaitForExit(10000) | Out-Null
}
