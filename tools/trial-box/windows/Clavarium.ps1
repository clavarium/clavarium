# CLAVARIUM, TO TRY ON THIS PC (#649): what a double-click on Clavarium.cmd runs on Windows. The "box" is a
# whole Ubuntu with Clavarium installed in local mode, as a WSL 2 distribution (Clavarium.wsl, beside this file).
# Same steps as on Linux and the Mac (clavarium-try.sh):
#   1. check what is needed BEFORE anything starts, and say plainly what is missing (all of it at once);
#   2. the box put in WSL once (its files in %LOCALAPPDATA%\Clavarium), then started and kept running;
#   3. "Clavarium starts..." until its page answers; 4. the browser opened on it.
#   Clavarium.ps1 [-Check] [-NoBrowser] [-Stop] [-Box PATH]
param([switch]$Check, [switch]$NoBrowser, [switch]$Stop, [string]$Box = (Join-Path $PSScriptRoot 'Clavarium.wsl'),
      [int]$WaitSeconds = 900)
$ErrorActionPreference = 'Continue'
$Name = 'Clavarium'; $Url = 'http://localhost:7717/'
$Home_ = Join-Path $env:LOCALAPPDATA 'Clavarium'
function Say($t) { Write-Host $t }
function Registered { (& wsl.exe --list --quiet 2>$null) -replace "`0", '' | Where-Object { $_.Trim() -eq $Name } }

if ($Stop) { & wsl.exe --terminate $Name | Out-Null; Say 'Clavarium stopped.'; exit 0 }

# -- 1. What is needed.
$missing = @(); $notes = @()
$build = [int](Get-CimInstance Win32_OperatingSystem).BuildNumber
$product = (Get-CimInstance Win32_OperatingSystem).Caption
$ramGb = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)
$freeGb = [math]::Round((Get-PSDrive -Name ($env:LOCALAPPDATA.Substring(0, 1))).Free / 1GB, 1)
if ($ramGb -lt 7.5) { $missing += "Memory: this PC has $ramGb GB; Clavarium needs 8 GB." }
if (-not (Registered) -and $freeGb -lt 20) { $missing += "Disk: $freeGb GB free; Clavarium needs 20 GB." }
$wslv = (& wsl.exe --version 2>$null) -replace "`0", ''
if ($LASTEXITCODE -ne 0 -or -not $wslv) {
    $missing += 'WSL is not installed: in PowerShell as administrator, run  wsl --install --no-distribution  then restart the PC.'
} else {
    $line = ($wslv | Select-String -Pattern '^WSL[^:]*:\s*([0-9.]+)' | Select-Object -First 1)
    if ($line) {
        $v = [version]$line.Matches[0].Groups[1].Value
        if ($v -lt [version]'2.4.4') { $missing += "WSL $v is too old: run  wsl --update  (2.4.4 or later)." }
    }
}
if (-not (Test-Path $Box) -and -not (Registered)) { $missing += "The box is missing: $Box" }
if ($build -lt 22000) { $notes += "Windows 10: the page works, but conversations could not start (nested virtualisation needs Windows 11)." }
if ($missing.Count -gt 0) { Say 'Clavarium cannot start on this PC yet:'; $missing | ForEach-Object { Say "  - $_" }; exit 2 }
$notes | ForEach-Object { Say "Note: $_" }
if ($Check) { Say "Ready to start here ($product, build $build, $ramGb GB, WSL: $($wslv | Select-Object -First 1))."; exit 0 }

# -- 2. The box in WSL, once; then started, and kept running by a hidden window.
if (-not (Registered)) {
    Say 'Clavarium is being set up (a few minutes, once)...'
    New-Item -ItemType Directory -Force -Path $Home_ | Out-Null
    $t = Get-Date
    & wsl.exe --import $Name $Home_ $Box --version 2
    if ($LASTEXITCODE -ne 0) { Say 'The box could not be put in WSL (above: why).'; exit 1 }
    Say ("Set up in {0:n0} s." -f ((Get-Date) - $t).TotalSeconds)
}
Say 'Clavarium starts...'
$t0 = Get-Date
Start-Process -WindowStyle Hidden -FilePath wsl.exe -ArgumentList @('-d', $Name, '-u', 'root', '--', 'sleep', 'infinity')
# -- 3. Its page.
$ok = $false
while (((Get-Date) - $t0).TotalSeconds -lt $WaitSeconds) {
    try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 $Url; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch { }
    Start-Sleep -Seconds 2
}
if (-not $ok) { Say "Clavarium did not answer after $WaitSeconds s."; exit 1 }
Say ("Clavarium is ready after {0:n0} s: $Url" -f ((Get-Date) - $t0).TotalSeconds)
# -- 4. The browser.
if (-not $NoBrowser) { Start-Process $Url }
exit 0
