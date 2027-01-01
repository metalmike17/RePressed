# Collects RePressed with its own copies of Node, ffmpeg and uv in dist\RePressed, then makes the zip and the installer.
param([string]$Version = '0.0.0')
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$node = 'v26.15.1'; $uv = '0.14.0'; $ff = 'ffmpeg-n8.1-latest-win64-lgpl-shared-8.1'
$root = Split-Path $PSScriptRoot; $tmp = Join-Path $root 'dist\tmp'; $app = Join-Path $root 'dist\RePressed'; $bin = Join-Path $app 'bin'
if (Test-Path "$root\dist") { Remove-Item "$root\dist" -Recurse -Force }
New-Item -ItemType Directory -Force $tmp, $bin, "$app\licenses" | Out-Null

function Get-Checked($url, $sums, $name) { # downloads a file and compares it with the publisher's checksum
  Invoke-WebRequest $url -OutFile "$tmp\$name"; Invoke-WebRequest $sums -OutFile "$tmp\sums.txt"
  $want = (Get-Content "$tmp\sums.txt" | Where-Object { $_ -match "[ *]$([regex]::Escape($name))$" } | Select-Object -First 1) -split '\s+' | Select-Object -First 1
  $got = (Get-FileHash "$tmp\$name" -Algorithm SHA256).Hash
  if (-not $want -or $want -ne $got) { throw "Checksum of $name does not match" }
  Expand-Archive "$tmp\$name" "$tmp\$([IO.Path]::GetFileNameWithoutExtension($name))"
}
Get-Checked "https://nodejs.org/dist/$node/node-$node-win-x64.zip" "https://nodejs.org/dist/$node/SHASUMS256.txt" "node-$node-win-x64.zip"
Get-Checked "https://github.com/astral-sh/uv/releases/download/$uv/uv-x86_64-pc-windows-msvc.zip" "https://github.com/astral-sh/uv/releases/download/$uv/uv-x86_64-pc-windows-msvc.zip.sha256" 'uv-x86_64-pc-windows-msvc.zip'
Get-Checked "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/$ff.zip" 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/checksums.sha256' "$ff.zip"

Copy-Item "$tmp\node-$node-win-x64\node-$node-win-x64\node.exe", "$tmp\uv-x86_64-pc-windows-msvc\uv.exe" $bin
Copy-Item "$tmp\$ff\$ff\bin\*" $bin -Exclude ffplay.exe
Copy-Item "$tmp\node-$node-win-x64\node-$node-win-x64\LICENSE" "$app\licenses\node.txt"; Copy-Item "$tmp\$ff\$ff\LICENSE.txt" "$app\licenses\ffmpeg.txt"
Invoke-WebRequest "https://raw.githubusercontent.com/astral-sh/uv/$uv/LICENSE-MIT" -OutFile "$app\licenses\uv.txt"
"RePressed includes unmodified copies of:`r`nNode.js $node, https://nodejs.org`r`nFFmpeg (LGPL build), https://ffmpeg.org, built by https://github.com/BtbN/FFmpeg-Builds`r`nuv $uv, https://github.com/astral-sh/uv" | Set-Content "$app\licenses\README.txt"
Copy-Item "$root\server.js", "$root\jobs.js", "$root\link.js", "$root\separate.py", "$root\package.json", "$root\README.md", "$PSScriptRoot\RePressed.bat", "$PSScriptRoot\repressed.ico" $app
if (Test-Path "$root\LICENSE") { Copy-Item "$root\LICENSE" $app }
Copy-Item "$root\public" $app -Recurse
Remove-Item $tmp -Recurse -Force

Compress-Archive $app "$root\dist\RePressed-Windows-portable.zip"
& "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" /Qp "/DVersion=$Version" "$PSScriptRoot\installer.iss"; if ($LASTEXITCODE) { throw 'The installer could not be built' }
Get-ChildItem "$root\dist" -File | ForEach-Object { '{0}  {1:n0} MB' -f $_.Name, ($_.Length / 1MB) }
