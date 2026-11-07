<# Download verified vocal checkpoints into the app's offline cache. #>
param([switch]$AllModels)
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\lib\sidecar-venv.ps1"
$ctx = Ensure-SidecarVenv -RepoRoot (Split-Path -Parent $PSScriptRoot)
$modelOption = if ($AllModels) { "--download-models" } else { "--download-clean-model" }
& $ctx.Python -m ai_sidecar.stems_melband $modelOption
if ($LASTEXITCODE -ne 0) { throw "Vocal separation model setup failed" }
