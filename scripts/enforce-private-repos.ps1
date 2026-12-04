<#
.SYNOPSIS
    Enforces Private Enterprise Mode and IP protection settings across all
    Enterprise Suite repositories on GitHub via `gh api`.
.EXAMPLE
    .\scripts\enforce-private-repos.ps1 -Owner "xity4uu-a11y"
#>
param(
    [string]$Owner = "xity4uu-a11y",
    [string[]]$Repos = @("aegisgate-platform", "a2a-clear")
)

$ErrorActionPreference = "Stop"

Write-Host "=== Enterprise Suite Private Mode & IP Protection Enforcer ===" -ForegroundColor Cyan

foreach ($repo in $Repos) {
    $full = "$Owner/$repo"
    Write-Host "`n[CHECK] Auditing $full ..." -ForegroundColor Yellow

    $current = gh api "repos/$full" | ConvertFrom-Json
    Write-Host ("  Current: visibility={0}, private={1}, has_pages={2}, has_wiki={3}, has_projects={4}" -f `
        $current.visibility, $current.private, $current.has_pages, $current.has_wiki, $current.has_projects)

    # Enforce private visibility and disable public wiki/projects exposure
    $updated = gh api -X PATCH "repos/$full" `
        -F private=true `
        -F has_wiki=false `
        -F has_projects=false | ConvertFrom-Json

    if ($updated.private -ne $true -or $updated.visibility -ne "private") {
        throw "FAILED to enforce private visibility on $full"
    }

    # Disable GitHub Pages if enabled so no private docs leak publicly
    if ($updated.has_pages -eq $true) {
        Write-Host "  [ACTION] Disabling GitHub Pages on $full ..." -ForegroundColor Magenta
        gh api -X DELETE "repos/$full/pages" 2>$null | Out-Null
    }

    # Enable Dependabot vulnerability alerts where available
    try {
        gh api -X PUT "repos/$full/vulnerability-alerts" 2>$null | Out-Null
        Write-Host "  [OK] Vulnerability alerts enabled." -ForegroundColor Green
    } catch {
        Write-Host "  [INFO] Vulnerability alerts endpoint skipped (plan/org policy)." -ForegroundColor DarkGray
    }

    Write-Host ("  [VERIFIED] {0} -> visibility={1}, private={2}, pages={3}, wiki={4}" -f `
        $full, $updated.visibility, $updated.private, $updated.has_pages, $updated.has_wiki) -ForegroundColor Green
}

Write-Host "`n[PASS] All target repositories verified in Private Enterprise Mode." -ForegroundColor Green
