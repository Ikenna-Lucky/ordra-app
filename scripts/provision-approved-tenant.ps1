param(
  [Parameter(Mandatory = $true)]
  [string]$ApiBaseUrl
)

$ErrorActionPreference = 'Stop'
$apiUri = [Uri]$ApiBaseUrl.TrimEnd('/')
if ($apiUri.Scheme -ne 'https' -or -not $apiUri.AbsolutePath.TrimEnd('/').EndsWith('/api')) {
  throw 'Expected an HTTPS API base URL ending in /api.'
}

$tenantName = Read-Host 'Approved business/workspace name'
$tenantSlug = Read-Host 'Workspace slug (lowercase letters, numbers, hyphens)'
$adminEmail = Read-Host 'First admin email'
$adminDisplayName = Read-Host 'First admin display name'
$marketCode = Read-Host 'Market profile code (NG, US, GB, or EU)'
$securePassword = Read-Host 'First admin password' -AsSecureString
$secureToken = Read-Host 'Render TENANT_PROVISIONING_TOKEN' -AsSecureString

$body = @{
  tenantName = $tenantName
  tenantSlug = $tenantSlug
  adminEmail = $adminEmail
  adminDisplayName = $adminDisplayName
  adminPassword = [System.Net.NetworkCredential]::new('', $securePassword).Password
  marketCode = $marketCode.ToUpperInvariant()
} | ConvertTo-Json

try {
  $request = @{
    Uri = "$($apiUri.AbsoluteUri.TrimEnd('/'))/tenants/provision"
    Method = 'Post'
    ContentType = 'application/json'
    Headers = @{ 'x-ordra-provisioning-token' = [System.Net.NetworkCredential]::new('', $secureToken).Password }
    Body = $body
  }
  $result = Invoke-RestMethod @request
  Write-Host "Created workspace $($result.tenant.slug) with active $($result.subscription.status) beta access."
  Write-Host 'Share the workspace slug and login URL with only its approved administrator.'
} finally {
  $body = $null
  $securePassword = $null
  $secureToken = $null
}
