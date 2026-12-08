# Hisobchi: cloudflared quick tunnel + .env WEBAPP_URL yangilash + npm start
# Ishga tushirish:  powershell -ExecutionPolicy Bypass -File .\start-dev.ps1
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$port = 3000
$envPath = Join-Path $PSScriptRoot '.env'
$logDir = Join-Path $PSScriptRoot 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir 'cloudflared.log'
$outFile = Join-Path $logDir 'cloudflared.out.log'
Remove-Item -LiteralPath $logFile, $outFile -ErrorAction SilentlyContinue

# cloudflared topish
$cf = Get-Command cloudflared -ErrorAction SilentlyContinue
if ($cf) { $cfPath = $cf.Source }
else {
    $cfPath = Join-Path $env:LOCALAPPDATA 'cloudflared\cloudflared.exe'
    if (-not (Test-Path -LiteralPath $cfPath)) { throw "cloudflared topilmadi. O'rnating: winget install --id Cloudflare.cloudflared" }
}

$cfProc = $null
try {
    # a) Tunnelni fonda ishga tushirish (cloudflared loglarini stderr'ga yozadi)
    Write-Host "Cloudflared tunnel ishga tushmoqda..."
    $cfProc = Start-Process -FilePath $cfPath `
        -ArgumentList @('tunnel', '--no-autoupdate', '--url', "http://localhost:$port") `
        -RedirectStandardError $logFile -RedirectStandardOutput $outFile `
        -WindowStyle Hidden -PassThru

    # b) Logdan manzilni topish (30 soniyagacha)
    $url = $null
    $deadline = (Get-Date).AddSeconds(30)
    while (-not $url -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 500
        if ($cfProc.HasExited) { break }
        if (Test-Path -LiteralPath $logFile) {
            $content = Get-Content -LiteralPath $logFile -Raw -ErrorAction SilentlyContinue
            if ($content) {
                $m = [regex]::Matches($content, 'https://[a-z0-9-]+\.trycloudflare\.com') |
                    Where-Object { $_.Value -ne 'https://api.trycloudflare.com' } | Select-Object -First 1
                if ($m) { $url = $m.Value }
            }
        }
    }
    if (-not $url) {
        Write-Host "Tunnel manzili 30 soniyada topilmadi. Log: $logFile" -ForegroundColor Red
        if (Test-Path -LiteralPath $logFile) { Get-Content -LiteralPath $logFile -Tail 20 }
        exit 1
    }
    Write-Host "Tunnel: $url" -ForegroundColor Green

    # c) .env dagi faqat WEBAPP_URL= qatorini almashtirish
    $utf8 = New-Object System.Text.UTF8Encoding $false
    $text = [IO.File]::ReadAllText($envPath)
    $nl = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
    $lines = [System.Collections.Generic.List[string]]($text -split '\r?\n')
    if ($lines.Count -gt 0 -and $lines[$lines.Count - 1] -eq '') { $lines.RemoveAt($lines.Count - 1) }
    $found = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -match '^\s*WEBAPP_URL\s*=') { $lines[$i] = "WEBAPP_URL=$url"; $found = $true }
    }
    if (-not $found) { $lines.Add("WEBAPP_URL=$url") }
    [IO.File]::WriteAllText($envPath, (($lines -join $nl) + $nl), $utf8)
    Write-Host ".env yangilandi (WEBAPP_URL)."

    # d) Ilovani ishga tushirish (lokal: polling, LOKAL baza data/hisobchi.db).
    #    Production (Turso) bazasiga faqat USE_TURSO=1 bo'lsa yoziladi — standart holatda yo'q.
    #    Polling production webhook'ni o'chiradi — chiqishda avtomatik qayta yoqiladi (e).
    $env:BOT_MODE = 'polling'
    if ($env:USE_TURSO -eq '1') { Write-Host "⚠️  USE_TURSO=1 — PRODUCTION bazasi ishlatiladi!" -ForegroundColor Yellow }
    npm start
}
finally {
    # e) To'xtatilganda cloudflared'ni o'chirish
    if ($cfProc -and -not $cfProc.HasExited) {
        Write-Host "Cloudflared to'xtatilmoqda..."
        Stop-Process -Id $cfProc.Id -Force -ErrorAction SilentlyContinue
    }
    # f) Production webhook'ni qayta o'rnatish (.env dagi PROD_URL)
    Write-Host "Production webhook qayta o'rnatilmoqda..."
    node scripts/set-webhook.js
}
