# Fetch MLB events data and save to local
# Tag ID 100381 = MLB

$apiUrl = "https://gamma-api.polymarket.com/events?tag_id=100381&limit=100&offset=0&active=true&closed=false&volume_min=10000"
$headers = @{
    "Accept" = "application/json"
}

# Get current timestamp
$timestamp = Get-Date -Format "yyyy-MM-ddTHH-mm-ss"
$outputFile = "mlb_events_$timestamp.json"
$outputPath = Join-Path $PSScriptRoot $outputFile

Write-Host "Fetching API: $apiUrl"

try {
    # Call API
    $response = Invoke-RestMethod -Uri $apiUrl -Headers $headers -Method GET
    
    # Convert to JSON and save
    $jsonContent = $response | ConvertTo-Json -Depth 10
    $jsonContent | Out-File -FilePath $outputPath -Encoding UTF8
    
    Write-Host "Data saved successfully!"
    Write-Host "File path: $outputPath"
    Write-Host "Retrieved $($response.Count) events"
    
    # Display summary
    Write-Host ""
    Write-Host "Event List:"
    Write-Host "----------------------------------------"
    $response | ForEach-Object {
        $title = $_.title
        $volume = [math]::Round($_.volume, 2)
        $endDate = $_.endDate
        Write-Host "- $title"
        Write-Host "  ID: $($_.id) | Volume: $volume | End: $endDate"
        Write-Host ""
    }
} catch {
    Write-Error "Request failed: $_"
}
