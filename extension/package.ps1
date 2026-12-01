$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$dist = Join-Path $root "dist"

$chromeDir = Join-Path $dist "chrome-unpacked"
$edgeDir   = Join-Path $dist "edge-unpacked"
$ffDir     = Join-Path $dist "firefox-unpacked"

$chromeZip = Join-Path $dist "anydown-extension-chrome-v1.zip"
$edgeZip   = Join-Path $dist "anydown-extension-edge-v1.zip"
$ffZip     = Join-Path $dist "anydown-extension-firefox-v1.zip"

if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item -ItemType Directory -Path $chromeDir -Force | Out-Null
New-Item -ItemType Directory -Path $edgeDir   -Force | Out-Null
New-Item -ItemType Directory -Path $ffDir     -Force | Out-Null

$sharedFiles = @("config.js", "background.js", "content.js", "youtube-page-bridge.js", "site-bridge.js", "rules.json", "README.md")

foreach ($target in @($chromeDir, $edgeDir, $ffDir)) {
  foreach ($f in $sharedFiles) {
    Copy-Item (Join-Path $root $f) (Join-Path $target $f)
  }
  Copy-Item (Join-Path $root "icons") (Join-Path $target "icons") -Recurse
}

Copy-Item (Join-Path $root "manifest.json")         (Join-Path $chromeDir "manifest.json")
Copy-Item (Join-Path $root "manifest.json")         (Join-Path $edgeDir   "manifest.json")
Copy-Item (Join-Path $root "manifest.firefox.json") (Join-Path $ffDir     "manifest.json")

Compress-Archive -Path (Join-Path $chromeDir "*") -DestinationPath $chromeZip -Force
Compress-Archive -Path (Join-Path $edgeDir   "*") -DestinationPath $edgeZip   -Force
Compress-Archive -Path (Join-Path $ffDir     "*") -DestinationPath $ffZip     -Force

Get-ChildItem $dist -Filter "*.zip" | Select-Object Name, Length
