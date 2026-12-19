# Access requests and Gmail HTTPS delivery

## What is implemented

- `/request-access`: validates and saves business requests. Success means stored, not approved or emailed.
- `/platform/access-requests`: separate platform-owner/admin sign-in, review, approval/rejection, invitation resend and email delivery status.
- `/accept-invitation#token=...`: one-time 48-hour password setup. Tokens are SHA-256 hashed in request records; only queued mail contains the invitation URL, and its body is erased after sending. Links are not placed in query strings or server logs.
- Review is platform-scoped; tenant users cannot approve requests. Approval and provisioning share one database transaction, including audit and queued email.
- Approval creates one initial branch and warehouse using existing tenant provisioning. It does not automatically create every requested location or configure a business workflow. The currently seeded operating market is United States/USD only. Approval refuses other markets rather than silently applying US settings. Keep those requests pending until market support is implemented.
- Gmail delivery is HTTPS only, with send-only OAuth. It retries transient delivery failures up to six times. Delivery can be at least once after network timeouts; do not promise exactly-once email.
- A successful Gmail API response records provider acceptance, not guaranteed inbox delivery.
- This provider serves onboarding mail. Existing tenant document-email/background-job systems are not silently converted by this change.

## Local setup

In `ordra-app`, use Node 24, start Postgres, then:

```powershell
npm run prisma:generate
.\node_modules\.bin\prisma.cmd migrate deploy
npm run prisma:seed
npm run dev
```

The frontend uses `NEXT_PUBLIC_API_BASE_URL`, default `http://localhost:4000/api`.
Set `PUBLIC_APP_URL=http://localhost:3000` on the backend. In production use the exact HTTPS frontend origin, with no trailing slash, and include it in CORS_ALLOWED_ORIGINS.

## First platform administrator

Customer workspace logins cannot approve requests. If no platform operator exists, create the first platform owner using the included one-time script. It refuses to overwrite or add to existing operators.

In your own PowerShell terminal inside `ordra-app`:

```powershell
$env:ORDRA_PLATFORM_OWNER_EMAIL = Read-Host 'Platform owner email'
$ordraOwnerPassword = Read-Host 'Platform owner password (12+ characters)' -AsSecureString
$env:ORDRA_PLATFORM_OWNER_PASSWORD = [System.Net.NetworkCredential]::new('', $ordraOwnerPassword).Password
try { npm run bootstrap:platform } finally {
  Remove-Item Env:ORDRA_PLATFORM_OWNER_PASSWORD
  Remove-Item Env:ORDRA_PLATFORM_OWNER_EMAIL
}
```

Never put these credentials in a commit or chat. Sign in at `/platform/access-requests`.

## Personal Gmail OAuth setup

1. Create a Google Cloud project and enable Gmail API.
2. Configure the OAuth consent screen and a Web application OAuth client. Configure the redirect URI for the OAuth tool you use. Request only `https://www.googleapis.com/auth/gmail.send`.
3. Authorise the Gmail mailbox that will send invitations. Obtain an offline refresh token using your own OAuth client. Google's OAuth Playground can do this with **Use your own OAuth credentials**; register `https://developers.google.com/oauthplayground` as its redirect URI if using that tool. Do not paste the token here.
4. Store these in the backend `.env` locally and as server secrets in production:

```dotenv
ONBOARDING_EMAIL_PROVIDER=gmail
PUBLIC_APP_URL=http://localhost:3000
ACCESS_REQUEST_REVIEW_EMAIL=your-review-inbox@gmail.com
GMAIL_SENDER_EMAIL=your-authorised-mailbox@gmail.com
GMAIL_CLIENT_ID=...
GMAIL_CLIENT_SECRET=...
GMAIL_REFRESH_TOKEN=...
```

5. Restart the API. The delivery loop checks stored pending emails every 15 seconds. Submit a real request, sign in as platform owner, approve it, then check delivery status and the recipient's inbox/spam folder.
6. Personal Gmail uses an external consent screen. Testing-mode refresh tokens with Gmail scopes expire after seven days. Configure publishing/verification for production as required by Google. HTTPS avoids SMTP ports but does not remove Google OAuth policies or daily sending limits.

Leave `ONBOARDING_EMAIL_PROVIDER=disabled` until credentials are ready. Requests are still saved; no fake mail delivery is reported. Reissue invitations if their 48-hour lifetime has elapsed while delivery was disabled.

## API

- Public `POST /api/access-requests`: company, email, market, locations, stockSetup, firstWorkflow. Fixed allowlists and bounded text. Repeated emails receive the same non-enumerating response.
- Public `POST /api/access-requests/accept-invitation`: token and password. Rate-limited; invitation consumption and password update are atomic.
- Platform owner/admin `GET /api/platform/access-requests` and `GET /api/platform/access-requests/delivery-status`: latest 100 records; no invitation hashes or message bodies.
- Platform owner/admin `POST /api/platform/access-requests/:id/approve`: tenantSlug, ownerName, countryCode.
- Platform owner/admin `POST /api/platform/access-requests/:id/reject`.
- Platform owner/admin `POST /api/platform/access-requests/:id/resend-invitation`: invalidates the previous token, supersedes pending old invitations, queues a new invitation. Already accepted invitations cannot be resent.

Access request and onboarding email tables are platform-owned because the applicant has no tenant yet. Do not expose them through tenant APIs. Gmail secrets remain server-only. Use exact trusted proxy configuration so public request throttling uses the real client IP.

Official references:

- https://developers.google.com/workspace/gmail/api/guides/sending
- https://developers.google.com/workspace/gmail/api/auth/scopes
- https://developers.google.com/identity/protocols/oauth2
