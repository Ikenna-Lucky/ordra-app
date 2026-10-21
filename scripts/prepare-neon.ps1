# Run only against a new, empty Ordra Neon project. This script never saves the URL.
$ErrorActionPreference = 'Stop'
$secureUrl = Read-Host 'Paste the Neon DIRECT PostgreSQL connection URL' -AsSecureString
$neonUrl = [System.Net.NetworkCredential]::new('', $secureUrl).Password
$uri = [Uri]$neonUrl

if ($uri.Scheme -notin @('postgresql', 'postgres') -or
    -not $uri.Host.EndsWith('.neon.tech', [StringComparison]::OrdinalIgnoreCase) -or
    $neonUrl -notmatch '(?:\?|&)sslmode=require(?:&|$)') {
  throw 'Expected a Neon PostgreSQL URL with sslmode=require. No migration was run.'
}
if ($uri.Host -match '-pooler\.') {
  throw 'Expected the direct Neon URL, not the pooled URL. No migration was run.'
}

if ($neonUrl -notmatch '(?:\?|&)connect_timeout=') {
  $separator = if ($neonUrl.Contains('?')) { '&' } else { '?' }
  $neonUrl += "${separator}connect_timeout=20"
}

Write-Host "Target host: $($uri.Host)"
Write-Host "Target database: $($uri.AbsolutePath.TrimStart('/'))"
$confirmation = Read-Host 'Type PREPARE to apply migrations and seed this database'
if ($confirmation -cne 'PREPARE') {
  throw 'Cancelled. No migration was run.'
}

try {
  $env:DATABASE_URL = $neonUrl
  npx.cmd prisma migrate deploy
  if ($LASTEXITCODE -ne 0) { throw 'Prisma migration failed.' }
  npm.cmd run prisma:seed
  if ($LASTEXITCODE -ne 0) { throw 'Production seed failed.' }
  Write-Host 'Neon schema and production seed completed.'
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  $neonUrl = $null
  $secureUrl = $null
}
