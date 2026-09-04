[CmdletBinding()]
param(
    [string]$AppName = "project-silksong",
    [string]$ResourceGroup = "rg-proxy",
    [string]$Add = "",
    [string]$Remove = "",
    [switch]$AddCurrent,
    [switch]$List,
    [switch]$Clear
)

$ErrorActionPreference = "Stop"
$env:AZURE_CORE_ONLY_SHOW_ERRORS = "true"

function Get-CurrentPublicIP {
    try {
        return (Invoke-RestMethod -Uri 'https://api.ipify.org?format=json' -TimeoutSec 5).ip
    } catch {
        try {
            return (Invoke-RestMethod -Uri 'https://ifconfig.me/ip' -TimeoutSec 5).Trim()
        } catch {
            return $null
        }
    }
}

function Get-AllowedIPs {
    $settingsJson = az webapp config appsettings list -g $ResourceGroup -n $AppName --only-show-errors -o json 2>$null
    if (-not $settingsJson) { return @() }
    $settings = $settingsJson | ConvertFrom-Json
    $entry = $settings | Where-Object { $_.name -eq "ALLOWED_IPS" }
    if ($entry -and $entry.value) {
        return @($entry.value.Split(",") | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    }
    return @()
}

function Set-AllowedIPs {
    param([string[]]$IPList)
    $val = ($IPList | Select-Object -Unique) -join ","
    Write-Host "Updating ALLOWED_IPS on Azure app '$AppName'..." -ForegroundColor Cyan
    az webapp config appsettings set -g $ResourceGroup -n $AppName --settings "ALLOWED_IPS=$val" --only-show-errors | Out-Null
    Write-Host "Updated successfully! Allowed IPs: $(if ($val) { $val } else { '(none - open to all)' })" -ForegroundColor Green
}

$currentIP = Get-CurrentPublicIP

if ($List) {
    $ips = Get-AllowedIPs
    Write-Host "`nCurrent allowed IPs for '$AppName':" -ForegroundColor Cyan
    if ($ips.Count -eq 0) {
        Write-Host "  (None configured)" -ForegroundColor Gray
    } else {
        foreach ($ip in $ips) {
            $isThisDevice = if ($ip -eq $currentIP) { " [This Device]" } else { "" }
            Write-Host "  - $ip$isThisDevice" -ForegroundColor Green
        }
    }
    Write-Host "Current device IP: $currentIP`n"
    return
}

if ($AddCurrent) {
    if (-not $currentIP) {
        Write-Error "Could not detect current public IP."
        return
    }
    $ips = [System.Collections.Generic.List[string]](Get-AllowedIPs)
    if ($ips.Contains($currentIP)) {
        Write-Host "Current device IP ($currentIP) is already allowed on '$AppName'." -ForegroundColor Yellow
        return
    }
    $ips.Add($currentIP)
    Set-AllowedIPs -IPList $ips
    return
}

if ($Add) {
    $ips = [System.Collections.Generic.List[string]](Get-AllowedIPs)
    foreach ($item in $Add.Split(",")) {
        $clean = $item.Trim()
        if ($clean -and -not $ips.Contains($clean)) {
            $ips.Add($clean)
        }
    }
    Set-AllowedIPs -IPList $ips
    return
}

if ($Remove) {
    $ips = [System.Collections.Generic.List[string]](Get-AllowedIPs)
    $clean = $Remove.Trim()
    if ($ips.Contains($clean)) {
        $ips.Remove($clean)
        Set-AllowedIPs -IPList $ips
    } else {
        Write-Host "IP '$clean' was not in the allowlist." -ForegroundColor Yellow
    }
    return
}

if ($Clear) {
    Set-AllowedIPs -IPList @()
    return
}

# Interactive mode
Write-Host "`n========================================================" -ForegroundColor Cyan
Write-Host "  Silksong Azure IP Gate Manager ($AppName)" -ForegroundColor Cyan
Write-Host "========================================================" -ForegroundColor Cyan
Write-Host "Current device public IP : $currentIP"
$existing = Get-AllowedIPs
Write-Host "Current allowed IPs      : $(if ($existing.Count) { $existing -join ', ' } else { '(none)' })"
Write-Host ""
Write-Host "Select an option:"
Write-Host "  [1] Allow this device ($currentIP)"
Write-Host "  [2] Manually enter an IP to allow"
Write-Host "  [3] Remove an IP from allowlist"
Write-Host "  [4] List allowed IPs"
Write-Host "  [5] Exit"
$choice = Read-Host "`nEnter choice [1-5]"

switch ($choice) {
    "1" {
        $ips = [System.Collections.Generic.List[string]](Get-AllowedIPs)
        if (-not $ips.Contains($currentIP)) {
            $ips.Add($currentIP)
            Set-AllowedIPs -IPList $ips
        } else {
            Write-Host "This device ($currentIP) is already allowed." -ForegroundColor Yellow
        }
    }
    "2" {
        $manual = Read-Host "Enter IP address or CIDR (e.g. 192.168.1.5 or 10.0.0.0/24)"
        if ($manual.Trim()) {
            $ips = [System.Collections.Generic.List[string]](Get-AllowedIPs)
            $ips.Add($manual.Trim())
            Set-AllowedIPs -IPList $ips
        }
    }
    "3" {
        $target = Read-Host "Enter IP to remove"
        if ($target.Trim()) {
            $ips = [System.Collections.Generic.List[string]](Get-AllowedIPs)
            if ($ips.Remove($target.Trim())) {
                Set-AllowedIPs -IPList $ips
            } else {
                Write-Host "IP not found in allowlist." -ForegroundColor Yellow
            }
        }
    }
    "4" {
        $ips = Get-AllowedIPs
        Write-Host "`nAllowed IPs:"
        $ips | ForEach-Object { Write-Host "  - $_" -ForegroundColor Green }
    }
    Default {
        Write-Host "Exiting."
    }
}
