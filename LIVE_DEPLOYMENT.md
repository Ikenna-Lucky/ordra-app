# Ordra first live deployment

This runbook is for an invite-only first live test. Do not copy
the local `ordra_dev` database or run `prisma:seed:demo` against Neon. The database,
object store, API and website are separate services. Store credentials in provider
dashboards, never in Git or the frontend.

## 0. Publish the release code

The existing Vercel `ordra-erp` project deploys its **main** branch. The latest
Ordra Settings/export work is on `dev-branch` in both repositories. Commit and
push the backend release changes to `dev-branch`, then merge reviewed pull
requests from `dev-branch` into `main` for `ordra-app` and `ordra-web`. Configure
Render to deploy `ordra-app` from `main` too. Verify the resulting commit SHA in
each provider dashboard before testing; updating `dev-branch` alone does not
update the public website.

## 1. Choose the service plans and region

The user currently prefers free plans and an existing Vercel deployment. Render's
Free web service sleeps when idle and cannot use a pre-deploy migration command.
Neon's Free plan has a short restore window. These are material limitations for
real records: arrange and test independent backups before inviting anyone to
enter non-disposable records. Vercel's Hobby plan is restricted to non-commercial
personal use; check the current plan terms before customer/investor use. Review
current vendor pricing and billing settings before selecting any paid plan.

For the first release, place Neon and Render in matching Frankfurt regions if
available. This is a latency choice, not a claim about every customer's data
residency. Record any customer-specific residency requirements before onboarding.

## 2. Neon: create the PostgreSQL database

1. In the Neon Console, create a new project named `Ordra Live`, in Frankfurt.
2. Keep its initial database empty. Copy its **direct** PostgreSQL connection
   string with TLS enabled. It becomes `DATABASE_URL` in Render only. Do not put
   it in `.env.example`, Vercel, a GitHub secret, or a chat message.
3. Check the restore window shown for the selected plan and document a separate
   backup procedure. A restore window is not a substitute for tested backups.
   With Docker Desktop running, `powershell -ExecutionPolicy Bypass -File .\scripts\backup-neon.ps1`
   creates a verified archive under Documents/Ordra Backups without saving the
   connection URL. Keep the archive private and place an encrypted copy offsite.
   Test restoring into an isolated database before relying on it.
4. On the Free plan, open PowerShell in `ordra-app`, run
   `powershell -ExecutionPolicy Bypass -File .\scripts\prepare-neon.ps1`, paste the
   **direct** Neon URL at the hidden prompt, check the displayed host/database,
   and type `PREPARE`. The script temporarily supplies `DATABASE_URL`, runs
   `npx prisma migrate deploy` and `npm run prisma:seed`, then removes the URL
   from its process environment. It allows extra connection time for a sleeping
   Neon compute and rejects pooled URLs. Never run `prisma migrate dev` on this database, and
   never run the demo seed. The production seed creates market profiles,
   permissions and a zero-price Invited Beta plan.
5. Before later schema releases, take a verified backup and run the same migration
   command manually. Paid Render web services can instead use a pre-deploy command.

## 3. Neon Object Storage: create private file storage

Neon Object Storage and Cloudflare R2 both provide S3-compatible file storage.
Ordra's current storage adapter uses PutObject, HeadObject and presigned GetObject,
which Neon supports. For this first live deployment, use Neon storage so there is
one fewer account to configure. This choice still needs a live upload and signed
download test before business exports are relied on.

1. In the Neon project, select the production branch, open **Object storage**,
   select **New bucket**, name it `ordra-live-files`, and choose **private** access.
   Do not choose `public_read`: exports can contain business records.
2. Create a branch-scoped storage credential with read and write scopes for
   server-side use. In the Neon Console, note the branch's S3 endpoint and region;
   save the credential's `token_id` (S3 Access Key ID) and
   `s3_secret_access_key` (S3 Secret Access Key) privately. Do not send them in chat.
3. Enter the exact endpoint, region, bucket name and keys into Render's
   environment settings using the names below. Do not assume the S3 signing
   region is the same text as the database region; use the value Neon provides.

Neon Free currently includes 5 GB of Object Storage per project. Cloudflare R2
Standard currently includes 10 GB-month per month and is an option later if
Ordra needs more file space or an independent storage provider. Neither object
store is, by itself, a backup of the PostgreSQL database.

## 4. Render: deploy `ordra-app`

Create a **Web Service** from `Ikenna-Lucky/ordra-app` after this code is committed
and pushed. Set the service region
to Frankfurt, health check path to `/api/health/live`, and these commands:

| Field | Value                                                          |
| ----- | -------------------------------------------------------------- |
| Build | `npm ci --include=dev && npx prisma generate && npm run build` |
| Start | `npm run start`                                                |

For a Free Render instance, perform migrations and seeding from your trusted
terminal first; pre-deploy commands are unavailable. On a paid Render web
service, set Pre-deploy to `npx prisma migrate deploy && npm run prisma:seed`.

Set these **Render environment variables**. Values in angle brackets are obtained
from the named service and must not be committed:

| Variable                    | Value                                                        |
| --------------------------- | ------------------------------------------------------------ |
| `NODE_ENV`                  | `production`                                                 |
| `DATABASE_URL`              | Neon direct PostgreSQL URL                                   |
| `CORS_ALLOWED_ORIGINS`      | `https://ordra-erp.vercel.app`                               |
| `TENANT_PROVISIONING_TOKEN` | Unique random secret of at least 32 characters               |
| `STORAGE_PROVIDER`          | `s3_compatible`                                              |
| `STORAGE_S3_ENDPOINT`       | Neon production branch S3 endpoint                           |
| `STORAGE_S3_REGION`         | Exact S3 region Neon provides (for example, `us-east-2`)     |
| `STORAGE_S3_BUCKET`         | `ordra-live-files` private bucket                            |
| `STORAGE_ACCESS_KEY_ID`     | Neon storage credential `token_id`                           |
| `STORAGE_SECRET_ACCESS_KEY` | Neon storage credential `s3_secret_access_key`               |
| `PAYMENT_GATEWAY_PROVIDER`  | `disabled` until billing is separately configured and tested |

Render supplies `PORT`; do not set it manually. `REDIS_URL` is not required by
the current API. Save the Render service's HTTPS URL for Vercel. Check that
`https://<render-service>/api/health/live` returns `status: ok` after deployment.
Check `/api/health` once to confirm that the API can query Neon too. If using
UptimeRobot, monitor `/api/health/live`, which does not query the database on
every ping. The API still establishes a database connection on startup, so
monitor Neon's compute usage; a keep-awake monitor is not a database backup or
an availability guarantee.
To generate the provisioning token locally in PowerShell, run:

```powershell
$tokenBytes = New-Object byte[] 48
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($tokenBytes)
[Convert]::ToBase64String($tokenBytes)
```

Copy the result directly into Render's `TENANT_PROVISIONING_TOKEN` setting and
your password manager. Do not save the result in a source file or send it in chat.

The first deployment may require creating the Vercel project first to learn its
exact HTTPS origin. If so, keep that initial website deployment private to the
team until its API URL is set and the full flow has passed.

## 5. Vercel: deploy `ordra-web`

The frontend already exists at `https://ordra-erp.vercel.app`. In its Vercel
project, set the following **Production environment variables**, then redeploy
after Render is healthy:

| Variable                   | Value                                       |
| -------------------------- | ------------------------------------------- |
| `NEXT_PUBLIC_API_BASE_URL` | `https://<render-service>.onrender.com/api` |
| `SITE_URL`                 | `https://ordra-erp.vercel.app`              |

These two variables are public URLs, not secrets. They are baked into the
frontend build, so a change requires redeployment. Copy the exact `SITE_URL`
into Render's `CORS_ALLOWED_ORIGINS`, then redeploy Render if it changed.

## 6. Before inviting anyone

1. Verify the API health endpoint and the website login page over HTTPS.
2. Provision only approved workspaces using the private provisioning token.
   Always choose an explicit supported market profile (`NG`, `US`, `GB`, or `EU`)
   to avoid the older Nigeria default. Use a unique admin email; provisioning
   refuses an email already registered in Ordra. In PowerShell from `ordra-app`,
   run `powershell -ExecutionPolicy Bypass -File .\scripts\provision-approved-tenant.ps1 -ApiBaseUrl https://<render-service>.onrender.com/api`.
   Enter the approved business name, lowercase workspace slug, admin email,
   admin display name and market code. The script prompts privately for the
   admin password and provisioning token; do not paste either into chat.
3. Confirm the first admin can log in, has an active subscription/approved beta
   access, and can create one customer, product and order.
4. Confirm an Operations export reaches Completed and its private signed link
   downloads the correct file. Confirm a user without export permission cannot
   obtain the file link.
5. Verify a database restore drill and file recovery, then invite testers. Do not
   treat a successful deployment as production ERP sign-off; the outstanding
   paid-invoice return/credit workflow and full end-to-end QA remain open.

## Secret handling

Never paste the Neon URL, storage keys, or provisioning token into chat, GitHub,
`ordra-web`, `.env.example`, screenshots, issue bodies, or Vercel public variables.
Render's environment settings are the intended runtime location for these values.
Local `.env` is ignored by Git and is only for local development.
