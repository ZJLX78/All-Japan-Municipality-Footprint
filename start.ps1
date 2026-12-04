$py = Get-ChildItem "$env:APPDATA\uv\python" -Recurse -Filter "python.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
if (-not $py) { $py = "python" }
Write-Host "Starting Japan Municipality Map at http://127.0.0.1:18080"
Start-Process "http://127.0.0.1:18080"
& $py -m http.server 18080 --bind 127.0.0.1 --directory $PSScriptRoot
