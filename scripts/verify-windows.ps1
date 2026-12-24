# Verify one installer or a complete extracted Windows x64 package.
param(
  [Parameter(Mandatory)][string]$Path,
  [string]$Publisher = "Monstar Lab Pte Ltd"
)
$ErrorActionPreference = "Stop"

function Assert-Publisher([string]$File, [string]$Expected) {
  $sig = Get-AuthenticodeSignature -LiteralPath $File
  # Windows can report an OS catalog signature for the vendor DLL instead
  # of the Authenticode signature embedded in the distributed file.
  if ($Expected -eq "Microsoft Corporation" -and $sig.Status -eq "Valid" -and
      $sig.SignatureType -eq "Catalog") {
    Write-Host "Checking embedded signature beneath catalog $($sig.SignerCertificate.Subject)"
    $bin = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    $tool = Get-ChildItem "$bin\10.*\x64\signtool.exe" -File |
      Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
    if (!$tool) { throw "Windows SDK SignTool is required to verify the embedded signature on $File" }
    # Without /a, SignTool checks embedded signatures. /tw warns on a
    # missing timestamp. Treat warnings (exit code 2) as failures.
    & $tool.FullName verify /pa /all /tw /v $File
    if ($LASTEXITCODE -ne 0) { throw "Embedded signature or timestamp verification failed on $File" }
    $cert = [Security.Cryptography.X509Certificates.X509Certificate]::CreateFromSignedFile($File)
    $signer = [Security.Cryptography.X509Certificates.X509Certificate2]::new($cert)
    if ($signer.GetNameInfo("SimpleName", $false) -ne $Expected) {
      throw "Expected an embedded signature from $Expected on $File"
    }
    return
  }
  if ($sig.Status -ne "Valid" -or !$sig.TimeStamperCertificate -or
      $sig.SignerCertificate.GetNameInfo("SimpleName", $false) -ne $Expected) {
    throw "Expected a timestamped signature from $Expected on $File. $($sig.StatusMessage) Type=$($sig.SignatureType) signer=$($sig.SignerCertificate.Subject) timestamp=$($sig.TimeStamperCertificate.Subject)"
  }
  Write-Host "Verified $File and timestamp from $($sig.TimeStamperCertificate.Subject)"
}

$item = Get-Item -LiteralPath $Path -Force
if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
  throw "Unexpected link at $Path"
}
if (!$item.PSIsContainer) {
  Assert-Publisher $item.FullName $Publisher
  return
}

$root = $item.FullName
$required = @{}
foreach ($name in @(
  'Opensky.exe',
  'dxcompiler.dll',
  'd3dcompiler_47.dll',
  'ffmpeg.dll',
  'Opensky_wer.dll',
  'vk_swiftshader.dll',
  'vulkan-1.dll',
  'resources\whisper\whisper-server.exe',
  'resources\whisper\whisper-server-compat.exe',
  'resources\llama\llama-server.exe',
  'resources\app.asar.unpacked\node_modules\@koromix\koffi-win32-x64\win32_x64\koffi.node'
)) {
  $required[(Join-Path $root $name)] = $true
}

# Only the top-level copy of this DLL ships signed by Microsoft.
$compiler = Join-Path $root 'd3dcompiler_47.dll'
foreach ($file in Get-ChildItem -LiteralPath $root -Recurse -Force) {
  if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "Unexpected link at $($file.FullName)"
  }
  if ($file.PSIsContainer -or $file.Extension -notin '.exe', '.dll', '.node') { continue }
  if ($file.FullName -eq $compiler) {
    Assert-Publisher $file.FullName "Microsoft Corporation"
  } else {
    Assert-Publisher $file.FullName $Publisher
  }
  $required.Remove($file.FullName)
}
if ($required.Count) { throw "Missing Windows components $($required.Keys -join ', ')" }
