# Requires Docker Desktop. Saves an archive outside the Git repository.
$ErrorActionPreference = 'Stop'
$secureUrl = Read-Host 'Paste the Neon DIRECT PostgreSQL connection URL' -AsSecureString
$neonUrl = [System.Net.NetworkCredential]::new('', $secureUrl).Password
$uri = [Uri]$neonUrl
if ($uri.Scheme -notin @('postgresql', 'postgres') -or
    -not $uri.Host.EndsWith('.neon.tech', [StringComparison]::OrdinalIgnoreCase) -or
    $neonUrl -notmatch '(?:\?|&)sslmode=require(?:&|$)') {
  throw 'Expected a Neon PostgreSQL URL with sslmode=require. No backup was run.'
}

$backupDir = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Ordra Backups'
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$backupName = 'ordra-neon-' + (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss') + '.dump'
$backupPath = Join-Path $backupDir $backupName

try {
  $env:DATABASE_URL = $neonUrl
  docker run --rm --env DATABASE_URL --env "BACKUP_NAME=$backupName" `
    --mount "type=bind,source=$backupDir,target=/backups" postgres:18-alpine `
    sh -c 'pg_dump --format=custom --no-owner --no-acl --file="/backups/$BACKUP_NAME" "$DATABASE_URL" && pg_restore --list "/backups/$BACKUP_NAME" >/dev/null'
  if ($LASTEXITCODE -ne 0) { throw 'Database backup or archive verification failed.' }
  $archive = Get-Item -LiteralPath $backupPath -ErrorAction Stop
  if ($archive.Length -eq 0) { throw 'Database backup is empty.' }
  Write-Host "Backup archive created and verified: $backupPath ($($archive.Length) bytes)"
  Write-Host 'Keep this private. Store an encrypted offsite copy and test a restore into an isolated database.'
} finally {
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  $neonUrl = $null
  $secureUrl = $null
}
