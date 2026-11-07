<#
.SYNOPSIS
  Install Mel-Band RoFormer stem backend into the sidecar venv.
#>
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\lib\sidecar-venv.ps1"
Install-SidecarExtra -RepoRoot (Split-Path -Parent $PSScriptRoot) -ExtraSpec "stems-melband" -Label "stems-melband extra (melband-roformer-infer)"
& "$PSScriptRoot\install-clean-vocal-model.ps1" -AllModels
Write-Host "Check GET /health for stems-melband capability / stems_melband_available: true"
Write-Host "Clean and standard vocal models cached. Use model_name=melband-clean or melband on POST /separate."
