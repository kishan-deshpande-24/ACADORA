$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot '.venv/Scripts/python.exe'
if (-not (Test-Path $python) -or -not (Test-Path 'node_modules')) {
    throw 'Run Setup.ps1 before starting ACADORA.'
}
$launch = @(
    @{ Name = 'ML service'; Directory = 'ml-service'; Command = "& '..\.venv\Scripts\python.exe' main.py" },
    @{ Name = 'Timetable engine'; Directory = 'timetable-engine'; Command = "& '..\.venv\Scripts\python.exe' main.py" },
    @{ Name = 'Backend'; Directory = '.'; Command = 'npm.cmd run dev -w backend' },
    @{ Name = 'Frontend'; Directory = '.'; Command = 'npm.cmd run dev -w frontend -- --strictPort' }
)
foreach ($service in $launch) {
    $title = $service.Name
    $command = '$Host.UI.RawUI.WindowTitle = ''ACADORA - ' + $title + '''; ' + $service.Command
    Start-Process powershell.exe -WorkingDirectory (Join-Path $PSScriptRoot $service.Directory) -ArgumentList '-NoProfile', '-NoExit', '-Command', $command
}
Write-Host 'When Vite displays its Local URL, open http://localhost:5173.'
Write-Host 'Keep all four service windows open. Close them to stop ACADORA.'
