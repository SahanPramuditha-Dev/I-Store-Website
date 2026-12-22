param(
    [Parameter(Mandatory)][string]$Installer,
    [string]$PreviousInstaller
)

$ErrorActionPreference = 'Stop'
$hostedRunner = $env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted'
if (-not $hostedRunner -and $env:USERNAME -ne 'WDAGUtilityAccount') {
    throw 'Run the lifecycle test on a disposable GitHub-hosted runner or in Windows Sandbox.'
}

$installerPath = (Resolve-Path -LiteralPath $Installer).Path
$candidateVersion = (Get-Item -LiteralPath $installerPath).VersionInfo.ProductVersion
$initialInstaller = $installerPath
$initialVersion = $candidateVersion
if ($PreviousInstaller) {
    $initialInstaller = (Resolve-Path -LiteralPath $PreviousInstaller).Path
    $initialVersion = (Get-Item -LiteralPath $initialInstaller).VersionInfo.ProductVersion
    if ([version]$initialVersion -ge [version]$candidateVersion) {
        throw "Upgrade fixture version $initialVersion must precede $candidateVersion."
    }
}
$uninstallRoot = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$data = Join-Path $env:LOCALAPPDATA 'iStore'
$backup = "$data.setup-backup"
$sentinel = Join-Path $data 'tenants\INSTALL-CI\lifecycle-test.txt'
$value = [guid]::NewGuid().ToString()

function Find-Installation {
    Get-ChildItem -LiteralPath $uninstallRoot -ErrorAction SilentlyContinue |
        Get-ItemProperty | Where-Object { $_.DisplayName -eq 'E Store' }
}

function Invoke-Setup($Executable, $Arguments) {
    $process = Start-Process -FilePath $Executable -ArgumentList $Arguments -WindowStyle Hidden -PassThru
    if (-not $process.WaitForExit(180000)) { throw "Timed out running $Executable" }
    if ($process.ExitCode -ne 0) { throw "$Executable exited with code $($process.ExitCode)." }
}

function Confirm-Data {
    if ((Get-Content -LiteralPath $sentinel -Raw) -cne $value) {
        throw 'The lifecycle test tenant data was not preserved.'
    }
    if (Test-Path -LiteralPath $backup) {
        throw 'A completed setup left an interrupted-install backup.'
    }
}

if ((Find-Installation) -or (Test-Path -LiteralPath $data) -or (Test-Path -LiteralPath $backup)) {
    throw 'The lifecycle test requires an unused Windows profile.'
}

Invoke-Setup $initialInstaller '/S /currentuser'
$entries = @(Find-Installation)
if ($entries.Count -ne 1) { throw 'Clean installation did not register exactly one product.' }
$entry = $entries[0]
if ($entry.DisplayVersion -ne $initialVersion) { throw "Expected Windows to register E Store $initialVersion." }
$uninstaller = [regex]::Match($entry.UninstallString, '^"([^"]+)"').Groups[1].Value
if (-not $uninstaller -or -not (Test-Path -LiteralPath $uninstaller)) { throw 'Uninstaller is missing.' }
$application = Join-Path (Split-Path -Parent $uninstaller) 'E Store.exe'
if (-not (Test-Path -LiteralPath $application)) { throw 'Installed E Store executable is missing.' }

New-Item -ItemType Directory -Path (Split-Path -Parent $sentinel) -Force | Out-Null
Set-Content -LiteralPath $sentinel -Value $value -NoNewline -Encoding ascii
Invoke-Setup $installerPath '/S /currentuser'
Confirm-Data
$entries = @(Find-Installation)
if ($entries.Count -ne 1 -or $entries[0].DisplayVersion -ne $candidateVersion) {
    throw "Expected a single Windows entry for E Store $candidateVersion after setup."
}

# Simulate the state left by a legacy uninstall that removed the live folder.
Rename-Item -LiteralPath $data -NewName 'iStore.setup-backup'
Invoke-Setup $installerPath '/S /currentuser'
Confirm-Data

Invoke-Setup $uninstaller '/S /currentuser'
if ((Find-Installation) -or (Test-Path -LiteralPath $application)) {
    throw 'Uninstall left the application or its Windows registry entry.'
}
Confirm-Data

Invoke-Setup $installerPath '/S /currentuser'
Confirm-Data
Invoke-Setup $uninstaller '/S /currentuser'
Confirm-Data
Write-Output 'Windows installer lifecycle passed.'
