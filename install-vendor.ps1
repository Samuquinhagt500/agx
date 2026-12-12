# Script para baixar as bibliotecas de exportação para a pasta vendor/
# Execute: powershell -ExecutionPolicy Bypass -File install-vendor.ps1

$vendorDir = "$PSScriptRoot\vendor"
if (-not (Test-Path $vendorDir)) {
    New-Item -ItemType Directory -Path $vendorDir | Out-Null
}

$urls = @{
    "jspdf.umd.min.js"      = "https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js"
    "autotable.min.js"      = "https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js"
    "xlsx.full.min.js"      = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"
}

Write-Host "Baixando bibliotecas para $vendorDir ..." -ForegroundColor Cyan

foreach ($name in $urls.Keys) {
    $url = $urls[$name]
    $dest = Join-Path $vendorDir $name
    try {
        Write-Host "  Baixando $name ..." -ForegroundColor Gray
        Invoke-WebRequest -Uri $url -OutFile $dest -TimeoutSec 60
        $size = (Get-Item $dest).Length
        Write-Host "    OK ($size bytes)" -ForegroundColor Green
    } catch {
        Write-Host "    FALHA: $($_.Exception.Message)" -ForegroundColor Red
    }
}

Write-Host "`nConcluído. Os arquivos estão em: $vendorDir" -ForegroundColor Cyan
Write-Host "O AGX usará os arquivos locais se existirem, caso contrário fará fallback para CDN." -ForegroundColor Gray
