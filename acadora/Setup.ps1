$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Executable failed with exit code $LASTEXITCODE." }
}

Get-Command npm.cmd, node.exe, py.exe -ErrorAction Stop | Out-Null
foreach ($service in @('backend', 'frontend', 'ml-service', 'timetable-engine')) {
    $config = Join-Path $service '.env'
    if (-not (Test-Path $config)) { Copy-Item "$service/.env.example" $config }
}
$backend = Get-Content backend/.env -Raw
if ($backend -match '(?m)^JWT_ACCESS_SECRET=replace-with-') {
    $secret = & node.exe -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
    $backend = $backend -replace '(?m)^JWT_ACCESS_SECRET=[^\r\n]*', "JWT_ACCESS_SECRET=$secret"
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'backend/.env'), $backend)
}
if ($backend -match '(?m)^DATABASE_PASSWORD=(replace-with-database-password|REPLACE_ME)\s*$' -or
    $backend -match '(?m)^DEMO_PASSWORD=\s*$') {
    throw 'Set DATABASE_PASSWORD and DEMO_PASSWORD in backend/.env first. See README.md.'
}

Invoke-Checked npm.cmd @('ci')
Invoke-Checked py.exe @('-3.12', '-m', 'venv', '.venv')
$python = Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
Invoke-Checked $python @('-m', 'pip', 'install', '-r', 'ml-service/requirements.txt', '-r', 'timetable-engine/requirements.txt')
Invoke-Checked npm.cmd @('run', 'seed', '-w', 'backend')
Push-Location ml-service
try { Invoke-Checked $python @('train.py') }
finally { Pop-Location }
Write-Host 'Setup complete. Run Start-ACADORA.ps1 to start the app.'
