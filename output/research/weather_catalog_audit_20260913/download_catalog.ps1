param([string]$TagId = '84')
$ErrorActionPreference = 'Stop'
$auditDir = $PSScriptRoot
$cacheDir = Join-Path $auditDir ('keyset_' + $TagId)
if ($TagId -eq '84' -and (Test-Path -LiteralPath (Join-Path $auditDir 'keyset_weather'))) { $cacheDir = Join-Path $auditDir 'keyset_weather' }
New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
$cursor = $null
$seenIds = [System.Collections.Generic.HashSet[string]]::new()
$pageIndex = 0
do {
    $url = 'https://gamma-api.polymarket.com/events/keyset?tag_id=' + $TagId + '&limit=500&order=id&ascending=true'
    if ($cursor) { $url += '&after_cursor=' + [uri]::EscapeDataString($cursor) }
    $path = Join-Path $cacheDir ('{0:D5}.json' -f $pageIndex)
    if (-not (Test-Path -LiteralPath $path)) {
        $ok = $false
        for ($attempt=0; $attempt -lt 4; $attempt++) {
            try { Invoke-WebRequest -Uri $url -OutFile ($path+'.tmp') -TimeoutSec 45; $null = Get-Content ($path+'.tmp') -Raw | ConvertFrom-Json; Move-Item -LiteralPath ($path+'.tmp') -Destination $path; $ok=$true; break }
            catch { if ($attempt -eq 3) { throw }; Start-Sleep -Seconds 2 }
        }
    }
    $page = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    foreach ($event in $page.events) { if (-not $seenIds.Add([string]$event.id)) { throw "Duplicate event ID $($event.id)" } }
    $nextCursor = $page.next_cursor
    if ($nextCursor -and $nextCursor -eq $cursor) { throw 'Repeated cursor' }
    $cursor = $nextCursor
    $pageIndex++
    @{downloaded_at=[DateTime]::UtcNow.ToString('o');tag_id=$TagId;pages=$pageIndex;events=$seenIds.Count;complete=(-not [bool]$cursor);last_slug=$page.events[-1].slug;next_cursor=$cursor} | ConvertTo-Json | Set-Content (Join-Path $auditDir ('progress_' + $TagId + '.json'))
    if ($pageIndex % 10 -eq 0 -or -not $cursor) { Write-Output "pages=$pageIndex events=$($seenIds.Count) last=$($page.events[-1].slug) complete=$(-not [bool]$cursor)" }
} while ($cursor)
