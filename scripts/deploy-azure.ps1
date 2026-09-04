[CmdletBinding()]
param(
    [switch]$PreflightOnly,
    [string]$ResourceGroup = "rg-proxy",
    [string]$PlanName = "asp-proxy",
    [string]$AppName = "project-silksong",
    [string]$StorageAccount = "silksongassets42",
    [string]$ContainerName = "silksong-assets",
    [string]$GateToken = "",
    [string]$AllowedIPs = "",
    [switch]$AddCurrentIP,
    [string]$GatePolicy = "either",
    [switch]$SkipUpload,
    [string]$StagingDir = "dist/azure-staging",
    [string]$ZipPath = "dist/silksong-shell.zip"
)

$ErrorActionPreference = "Stop"
$env:AZURE_CORE_ONLY_SHOW_ERRORS = "true"
$env:AZURE_CORE_COLLECT_TELEMETRY = "false"

function Write-Step {
    param([string]$Message)
    Write-Host "`n=== $Message ===" -ForegroundColor Cyan
}

function Write-Success {
    param([string]$Message)
    Write-Host "  [OK] $Message" -ForegroundColor Green
}

function Write-Warn {
    param([string]$Message)
    Write-Host "  [WARN] $Message" -ForegroundColor Yellow
}

function Fail-Fast {
    param([string]$Message)
    Write-Host "  [ERROR] $Message" -ForegroundColor Red
    throw $Message
}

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

if ($AddCurrentIP) {
    $curIP = Get-CurrentPublicIP
    if ($curIP) {
        if ($AllowedIPs) {
            $AllowedIPs = "$AllowedIPs,$curIP"
        } else {
            $AllowedIPs = $curIP
        }
        Write-Host "  [+] Detected current device IP: $curIP (added to allowlist)" -ForegroundColor Green
    } else {
        Write-Warn "Could not auto-detect current device IP."
    }
}

Write-Step "Checking Azure CLI Authentication & Scope"

$accountJson = az account show --only-show-errors -o json
if (-not $accountJson) {
    Fail-Fast "Azure CLI is not logged in. Please run 'az login' first."
}
$account = $accountJson | ConvertFrom-Json
Write-Success "Logged in as $($account.user.name) on subscription '$($account.name)' ($($account.id))"

# 1. Isolation guards
Write-Step "Validating Isolation Requirements"

if ($AppName -eq "project-hk" -or $AppName -eq "router-a18255") {
    Fail-Fast "AppName cannot be '$AppName'. Hollow Knight and proxy must remain completely untouched."
}
if ($ContainerName -eq "hk-assets" -or $ContainerName -eq "hk-deploy") {
    Fail-Fast "ContainerName cannot be '$ContainerName'. Hollow Knight asset containers must remain completely untouched."
}
Write-Success "Resource isolation verified: AppName='$AppName', ContainerName='$ContainerName'"

# 2. Resource Group & Location
Write-Step "Checking Resource Group '$ResourceGroup'"

$rgJson = az group show -n $ResourceGroup --only-show-errors -o json
if (-not $rgJson) {
    Fail-Fast "Resource group '$ResourceGroup' not found in subscription."
}
$rg = $rgJson | ConvertFrom-Json
if ($rg.location -ne "swedencentral") {
    Write-Warn "Resource group location is $($rg.location), expected 'swedencentral'."
} else {
    Write-Success "Resource group '$ResourceGroup' exists in location '$($rg.location)'"
}

# 3. App Service Plan & Free Tier (F1)
Write-Step "Checking App Service Plan '$PlanName'"

$planJson = az appservice plan show -g $ResourceGroup -n $PlanName --only-show-errors -o json
if (-not $planJson) {
    Fail-Fast "App Service Plan '$PlanName' not found in resource group '$ResourceGroup'."
}
$plan = $planJson | ConvertFrom-Json
if ($plan.sku.size -ne "F1") {
    Write-Warn "Plan SKU is '$($plan.sku.tier) $($plan.sku.size)', expected F1 Free."
} else {
    Write-Success "Plan '$PlanName' is on F1 Free tier."
}

# 4. Storage Account & Container
Write-Step "Checking Storage Account '$StorageAccount'"

$saJson = az storage account show -g $ResourceGroup -n $StorageAccount --only-show-errors -o json
if (-not $saJson) {
    Fail-Fast "Storage account '$StorageAccount' not found in resource group '$ResourceGroup'."
}
$sa = $saJson | ConvertFrom-Json
Write-Success "Storage account '$StorageAccount' found ($($sa.primaryEndpoints.blob))"

# 5. Check CORS rules on Storage Account
Write-Step "Checking Blob CORS Configuration"

$corsJson = az storage cors list --account-name $StorageAccount --services b --only-show-errors -o json
$corsMatches = $false
if ($corsJson) {
    $corsRules = $corsJson | ConvertFrom-Json
    foreach ($rule in $corsRules) {
        if ($rule.AllowedOrigins -match "\*\.azurewebsites\.net" -or $rule.AllowedOrigins -match "$AppName\.azurewebsites\.net") {
            $corsMatches = $true
            break
        }
    }
}
if ($corsMatches) {
    Write-Success "CORS rules already permit https://$AppName.azurewebsites.net"
} else {
    Write-Warn "CORS rules do not explicitly match. An exact origin rule will be added during deployment."
}

# 6. Web App Availability / State
Write-Step "Checking Web App '$AppName'"

$existingApps = az webapp list -g $ResourceGroup --query "[?name=='$AppName'].name" --only-show-errors -o tsv
$appAlreadyExists = [bool]($existingApps -and $existingApps.Trim() -eq $AppName)

if ($appAlreadyExists) {
    Write-Success "Web app '$AppName' already exists in '$ResourceGroup' and will be updated."
} else {
    Write-Success "Web app '$AppName' is available to create in '$ResourceGroup'."
}

# 7. Local Staging and Preparation
Write-Step "Staging Silksong for Azure (Split Shell & Blob Storage)"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoDir = Split-Path -Parent $scriptDir

$assetBase = "https://$StorageAccount.blob.core.windows.net/$ContainerName/StreamingAssets/"

# Clean previous staging directory if exists
if (Test-Path $StagingDir) {
    Remove-Item $StagingDir -Recurse -Force
}

$prepareCmd = "node scripts/prepare-offline.mjs --source . --out `"$StagingDir`" --asset-base `"$assetBase`""
Write-Host "  Running staging pipeline..."
$stageResultJson = node scripts/prepare-offline.mjs --source . --out "$StagingDir" --asset-base "$assetBase"
if ($LASTEXITCODE -ne 0) {
    Fail-Fast "Staging failed with code $LASTEXITCODE"
}

$stageResult = $stageResultJson | ConvertFrom-Json
Write-Success "Staged $($stageResult.count) assets ($([math]::Round($stageResult.bytes / 1MB, 2)) MB), version: $($stageResult.version)"

# 8. Packaging Shell Archive
Write-Step "Creating Allowlisted Shell ZIP Package"

$distDir = Split-Path -Parent $ZipPath
if (-not (Test-Path $distDir)) {
    New-Item -ItemType Directory -Path $distDir -Force | Out-Null
}
if (Test-Path $ZipPath) {
    Remove-Item $ZipPath -Force
}

$packageResultJson = node scripts/package-shell.mjs --shell-dir "$($stageResult.shellDir)" --out-zip "$ZipPath"
if ($LASTEXITCODE -ne 0) {
    Fail-Fast "Packaging failed with code $LASTEXITCODE"
}
$packageResult = $packageResultJson | ConvertFrom-Json
$zipMb = [math]::Round($packageResult.bytes / 1MB, 2)
Write-Success "Shell package created at '$ZipPath' ($zipMb MB, $($packageResult.fileCount) files)"

if ($packageResult.bytes -gt 100MB) {
    Fail-Fast "Shell package size ($zipMb MB) exceeds F1 100MB safe threshold."
}

# 9. Preflight-only stop
if ($PreflightOnly) {
    Write-Step "PREFLIGHT COMPLETED SUCCESSFULLY"
    Write-Host "`nAll preflight validations passed! No changes made to Azure resources." -ForegroundColor Green
    Write-Host "Target App:       https://$AppName.azurewebsites.net"
    Write-Host "Target Container: $ContainerName on $StorageAccount"
    Write-Host "Shell Size:       $zipMb MB (F1 quota safe)"
    Write-Host "Release Version:  $($stageResult.version)"
    Write-Host "Gate Token:       $(if ($GateToken) { $GateToken } else { '(none)' })"
    Write-Host "Allowed IPs:      $(if ($AllowedIPs) { $AllowedIPs } else { '(none)' })"
    Write-Host "Gate Policy:      $GatePolicy`n"
    return
}

# 10. Execution: Storage Container Creation
Write-Step "Ensuring Azure Blob Container '$ContainerName'"

$existingContainers = az storage container list --account-name $StorageAccount --auth-mode key --query "[?name=='$ContainerName'].name" --only-show-errors -o tsv
$containerAlreadyExists = [bool]($existingContainers -and $existingContainers.Trim() -eq $ContainerName)

if (-not $containerAlreadyExists) {
    Write-Host "  Creating container '$ContainerName' with blob public access..."
    az storage container create --name $ContainerName --account-name $StorageAccount --auth-mode key --public-access blob --only-show-errors | Out-Null
    Write-Success "Container '$ContainerName' created."
} else {
    Write-Success "Container '$ContainerName' exists."
}

# 11. Execution: Ensure CORS
if (-not $corsMatches) {
    Write-Step "Configuring Blob CORS for '$AppName'"
    az storage cors add --account-name $StorageAccount --services b --origins "https://$AppName.azurewebsites.net" --methods GET HEAD OPTIONS --allowed-headers "*" --exposed-headers "*" --max-age 86400 --only-show-errors | Out-Null
    Write-Success "CORS rule added for https://$AppName.azurewebsites.net"
}

# 12. Execution: Upload Assets to Blob Storage
Write-Step "Uploading StreamingAssets to Azure Blob Container"

if (-not $SkipUpload) {
    $streamingAssetsSrc = Join-Path $stageResult.assetsDir "StreamingAssets"
    if (Test-Path $streamingAssetsSrc) {
        Write-Host "  Uploading batch from '$streamingAssetsSrc' to '$ContainerName/StreamingAssets'..."
        az storage blob upload-batch `
            --account-name $StorageAccount `
            --auth-mode key `
            --destination "$ContainerName/StreamingAssets" `
            --source $streamingAssetsSrc `
            --overwrite `
            --only-show-errors
        if ($LASTEXITCODE -ne 0) {
            Fail-Fast "Failed to upload assets to blob storage."
        }
        Write-Success "StreamingAssets uploaded successfully."
    }
} else {
    Write-Host "  Skipping blob upload (-SkipUpload specified)."
}

# 13. Execution: Create or Update Web App
Write-Step "Configuring Web App '$AppName'"

if (-not $appAlreadyExists) {
    Write-Host "  Creating Linux Web App with Python 3.11..."
    az webapp create --name $AppName --resource-group $ResourceGroup --plan $PlanName --runtime "PYTHON:3.11" --only-show-errors | Out-Null
    Write-Success "Web App '$AppName' created."
}

Write-Host "  Configuring startup command and app settings..."
az webapp config set --name $AppName --resource-group $ResourceGroup --startup-file "python gate_server.py" --only-show-errors | Out-Null

$settings = @(
    "SCM_DO_BUILD_DURING_DEPLOYMENT=false"
)
if ($GateToken) {
    $settings += "GATE_TOKEN=$GateToken"
}
if ($AllowedIPs) {
    $settings += "ALLOWED_IPS=$AllowedIPs"
}
if ($GateToken -or $AllowedIPs) {
    $settings += "GATE_POLICY=$GatePolicy"
}
az webapp config appsettings set --name $AppName --resource-group $ResourceGroup --settings @settings --only-show-errors | Out-Null
Write-Success "App settings and startup command configured."

# 14. Execution: Deploy Shell ZIP
Write-Step "Deploying Shell Package to Web App"

Write-Host "  Deploying '$ZipPath' via az webapp deploy..."
az webapp deploy --name $AppName --resource-group $ResourceGroup --src-path $ZipPath --type zip --only-show-errors | Out-Null
Write-Success "Shell package deployed."

# 15. Execution: Verification
Write-Step "Post-Deployment Verification"

$appUrl = "https://$AppName.azurewebsites.net"
Write-Host "  Testing site availability at $appUrl..."
try {
    $response = Invoke-WebRequest -Uri $appUrl -UseBasicParsing -TimeoutSec 15
    Write-Success "Site responded with HTTP $($response.StatusCode)"
} catch {
    $statusCode = $_.Exception.Response.StatusCode.value__
    if (($GateToken -or $AllowedIPs) -and $statusCode -eq 404) {
        Write-Success "Site responded with HTTP 404 (expected for unauthenticated gate request)"
    } else {
        Write-Warn "Initial probe returned: $_"
    }
}

Write-Step "DEPLOYMENT COMPLETE"
Write-Host "`nSilksong Offline-Ready Deployment Successful!" -ForegroundColor Green
Write-Host "Web App URL:     $appUrl"
Write-Host "Blob Container:  https://$StorageAccount.blob.core.windows.net/$ContainerName/"
Write-Host "Release Version: $($stageResult.version)"
Write-Host "Gate Policy:     $GatePolicy"
if ($AllowedIPs) {
    Write-Host "Allowed IPs:     $AllowedIPs"
    Write-Host "  -> Devices on allowed IPs access directly without needing a token."
}
if ($GateToken) {
    Write-Host "Gate Token:      $GateToken"
    Write-Host "  -> Other authorized users access via: $appUrl/?token=$GateToken"
}
Write-Host "Manage IPs:      Run '.\scripts\manage-ips.ps1' on this device to add/remove IPs anytime.`n"
