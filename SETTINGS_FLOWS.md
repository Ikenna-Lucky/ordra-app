# Settings delivery and retention

The Settings flows now have processing implementations, rather than queue records alone. The additive `20261221130000_settings_delivery` migration has been applied to the local `ordra_dev` database and the isolated QA database.

## Employee invitations

- Inviting a member creates their tenant membership and queues their email in the same transaction as the audit event.
- Invitations expire after 48 hours, can be accepted once, and are invalidated by resending or disabling the membership.
- A new user chooses a password. An existing Ordra user confirms their existing password; accepting an invitation never resets their shared credentials or changes their profile.
- Invited members must accept their invitation before an administrator can activate them. Acceptance is protected against concurrent submissions.
- The Settings role selector requires a deliberate choice when roles are available; it no longer defaults to Tenant Admin. Invited members have a **Resend invitation** action.
- If neither Gmail delivery setting is enabled, invitation creation fails with a setup message instead of claiming that an email was queued successfully.

Employee invitations use the existing onboarding Gmail queue. Its enabled setting is `ONBOARDING_EMAIL_PROVIDER=gmail`. `PUBLIC_APP_URL` must be the exact frontend origin. Production invitations require HTTPS.

## Workspace emails

Set `WORKSPACE_EMAIL_ENABLED=true` in the server environment to run delivery. It uses the existing `GMAIL_SENDER_EMAIL`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` and `GMAIL_REFRESH_TOKEN` values. There is no SMTP integration and the Gmail sender remains the configured Ordra mailbox.

The worker polls every 15 seconds, atomically claims a dispatch, rechecks the requester's current membership and email permission, and records the Gmail message identifier on success. Plain text and HTML messages are supported using the [Gmail HTTPS API](https://developers.google.com/workspace/gmail/api/guides/sending).

Explicit provider rejections use bounded exponential backoff, with at most six attempts. A timeout or interrupted send has an uncertain outcome: it is marked as needing attention rather than automatically sent again. Check the sender mailbox before composing a replacement. This avoids promising exactly-once delivery across a database and an external mailbox.

When workspace delivery is disabled, the send endpoint returns a setup message without creating an undeliverable queue item. Existing queue items remain available until delivery is enabled.

## PDF documents and private storage

The document worker processes queued requests every five seconds. It rechecks the requester's current permissions and resolves tenant-scoped source records before generating PDF output for:

- Invoices and credit notes.
- Purchase orders and goods received records.
- Dispatch notes.

PDFs show the actual source reference, status, party, quantities and applicable totals. The default template can override the title and footer. These are operational document outputs; rendering does not post transactions, change source records or provide tax authority validation.

Files are stored beneath a tenant-specific object key. A completed render can reuse its existing file. Failed or interrupted renders remain visibly failed and can be requested again. Downloads use the existing tenant/source-permission checks and short-lived signed URLs. Settings refreshes queued document/email progress automatically; PDF links can be prepared again after expiry.

### Connect Neon Object Storage

Ordra uses the existing S3-compatible storage client with the Neon project's branch endpoint. The database connection and Ordra authentication do not need changing. See [Neon buckets](https://neon.com/docs/storage/buckets), [storage credentials](https://neon.com/docs/storage/authentication) and [supported regions](https://neon.com/docs/storage/overview#limits).

1. Open the existing Ordra project in the Neon Console. Select the branch that this environment should use.
2. Open **Object storage**, click **Create bucket** (or **create a bucket yourself** on an empty branch), name it `ordra-documents`, and select **Private**.
3. Open **Connect → Storage → Parameters only** for that branch. Copy the endpoint and S3 region. To create dedicated credentials, use **Settings → Credentials → Create credential**, name it `ordra-storage`, and select both `storage:read` and `storage:write`.
4. Map the displayed values into the backend environment:

| Neon value                                       | Ordra environment variable  |
| ------------------------------------------------ | --------------------------- |
| `AWS_ENDPOINT_URL_S3`                            | `STORAGE_S3_ENDPOINT`       |
| `AWS_REGION`                                     | `STORAGE_S3_REGION`         |
| `AWS_ACCESS_KEY_ID` / credential `token_id`      | `STORAGE_ACCESS_KEY_ID`     |
| `AWS_SECRET_ACCESS_KEY` / `s3_secret_access_key` | `STORAGE_SECRET_ACCESS_KEY` |

In `ordra-app/.env`, replace any existing storage entries rather than duplicating them:

```dotenv
STORAGE_PROVIDER=s3_compatible
STORAGE_S3_ENDPOINT="PASTE_THE_BRANCH_STORAGE_ENDPOINT"
STORAGE_S3_REGION="PASTE_THE_S3_REGION"
STORAGE_S3_BUCKET=ordra-documents
STORAGE_ACCESS_KEY_ID="PASTE_THE_ACCESS_KEY_ID"
STORAGE_SECRET_ACCESS_KEY="PASTE_THE_SECRET_ACCESS_KEY"
```

Use Neon's exact endpoint and signing region; do not reuse the previous provider's endpoint, `/storage/v1/s3` path or `auto` region. Store credentials only in the backend environment, never in chat, Git or `NEXT_PUBLIC_*` variables. `DATABASE_URL` remains unchanged.

5. Restart the backend: Ctrl+C in its terminal, then `npm run dev` from `ordra-app`. Do not start a second backend on the same port.
6. Generate a document from an existing source record in Settings → Documents. Wait for its status to update, prepare its download link and open the PDF. Check that the object also appears in the selected Neon bucket.
7. Add the same storage variable names in the deployed backend environment, using that environment's branch endpoint and credentials.

If Object storage or the Storage connection tab is unavailable, check the project's region against the supported-region list before changing the database or creating another project. Buckets and endpoints are branch-specific, so keep the bucket, endpoint and credential branch consistent.

Live Neon storage verification passed on 22 December 2026 using the configured local backend environment. Ordra generated a temporary 1,952-byte PDF containing no customer data, uploaded it to a unique diagnostic key, checked its stored size, downloaded identical bytes through a five-minute signed URL, and deleted the test object. A subsequent existence check confirmed removal. No tenant database records were created or changed, and no credentials or signed URLs were printed. This verifies the storage connection; generating and downloading a document through a signed-in tenant's full application workflow remains a separate end-to-end check. Deployed backends need their own storage environment configuration.

## Retention cleanup

`RETENTION_CLEANUP_ENABLED=false` is the default. Enable it only after reviewing the saved policies. The scheduler runs hourly when set to `true`.

- A legal hold on any policy pauses cleanup across the tenant, even if that policy is disabled. All holds must be removed before cleanup resumes.
- Policy editing and cleanup use the same tenant lock so a hold change cannot race an active cleanup batch.
- Audit/support records require at least 365 days; other supported subjects require at least 30 days.
- Each run is bounded to 100 eligible records per subject, or 10 unlinked stored files per tenant. Active jobs and linked files are preserved.
- File objects are removed through the configured storage provider; metadata removal is retried safely if the storage request fails. Storage failure rolls back the database cleanup batch. An uncertain external object deletion may already have happened; subsequent cleanup retries tolerate an already absent object.
- Cleanup covers audit history, notifications, expired support grants, terminal exports/renders/jobs and unlinked files. It never deletes invoices, ledger entries, stock movements, orders or other financial source records.
- Removed-record counts are recorded in audit history. There are no enabled retention policies in the current local workspace at the time of implementation.

## Verification

Tests require Node 24.9 or later within the Node 24 release and a disposable PostgreSQL database whose name ends in `_qa` or `_test`. Test commands enable Node's VM module support so Jest can load PDFKit's ESM dependencies; the production runtime does not need this test flag.

```powershell
$env:ORDRA_TEST_DATABASE_URL='postgresql://USER:PASSWORD@localhost:5432/ordra_settings_qa?schema=public'
npm run test:integration
```

Provider calls in the new integration tests are mocked. These integration tests do not send real Gmail messages, upload to cloud storage or delete live retention data. The separate live Neon connection check is recorded above.

Validation results: 185 existing unit tests passed. The targeted Settings run passed all 63 checks across eight suites, including all five PDF types, private downloads, expiry/resend/cancellation/concurrent acceptance, worker concurrency and stale retry reads, revoked permissions, legal holds and tenant-safe file cleanup. The latest full integration run (22 December 2026) passed all 106 tests across 12 suites. The two earlier order-edit failures came from tests submitting an unsupported `note` field; their corrected payloads now verify actual edits through approval, while still asserting that unsupported fields are rejected. The API contract is unchanged. These results overlap; they should not be added together as a unique test total.

Both local processing switches remain off. Enabling persistent workspace delivery and retention scheduling was blocked by automatic approval review pending the user's explicit approval of those ongoing side effects.
