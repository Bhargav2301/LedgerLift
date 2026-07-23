# LedgerLift deployment and recovery runbook

## Environment separation

LedgerLift uses three explicit runtime identities through `LEDGERLIFT_APP_ENV`:

| Environment | Purpose | Data policy | Deployment rule |
| --- | --- | --- | --- |
| `development` | Local engineering and parser work | Synthetic or approved test statements only | Never exposed to customers |
| `staging` | Release candidate verification | Isolated staging database; invited testers only | Must pass the release gate before promotion |
| `production` | Closed-beta customer usage | Production D1 data and saved exports | Deploy only an immutable verified checkpoint |

Set `LEDGERLIFT_RELEASE` to the release name or commit identifier. `/api/health` exposes only the environment, release, database reachability, latency, and timestamp; it exposes no customer data.

## Monitoring and alerts

- Poll `/api/health` every five minutes. Alert after two consecutive non-200 responses or latency above five seconds.
- Application workflows emit one-line JSON logs with `timestamp`, `service`, `level`, and `event` fields.
- Alert on `health.check_failed`, `security.rate_limit_exceeded`, repeated `auth.access_denied`, and extraction/export failures from the Operations exception queue.
- The administrator Operations page refreshes every 30 seconds and shows service health, database status, rate limiting, backup freshness, exceptions, and audit events.

## Backup policy

- An administrator downloads a full LedgerLift snapshot from **Operations → Download backup** at least weekly and before retention cleanup, migrations, or role restructuring.
- The snapshot contains workspaces, users without invitation tokens, bank conversion history, general PDF extraction data, retained Excel workbooks, and audit records.
- Every snapshot has a SHA-256 checksum and a `ledgerlift-backup-v1` manifest. Backup creation is itself audited.
- Keep at least four weekly snapshots in encrypted organization-controlled storage with access limited to administrators.

## Recovery procedure

1. Stop write access by limiting the affected environment to the owner administrator.
2. Preserve the current database and download a final snapshot if the service is still readable.
3. Validate the selected backup against `/api/admin/backups` using `POST`; do not restore a checksum mismatch.
4. Restore into a clean staging D1 database first, preserving primary keys and loading tables in dependency order: workspaces, users, conversions and PDF documents, exports, then audit events.
5. Run the release gate and verify sign-in, history retrieval, statement review, general PDF extraction, PDF page editing, saved-export download, settings, and the Operations dashboard.
6. Promote only after row counts in the backup manifest reconcile with the restored database. Record the recovery in the audit trail.

The application intentionally does not offer one-click in-place restore because an accidental or malicious restore could overwrite current financial records.

## Rollback

- Sites checkpoints are immutable. If a release fails, redeploy the most recent verified checkpoint.
- Database migrations must be additive during the closed beta. Do not remove columns or tables in the same release that introduces a replacement.
- Rolling back the application does not require dropping `pdf_documents`; the additive table can remain unused until the updated application is redeployed.
- After rollback, verify `/api/health`, open one saved conversion, and re-download one retained export.
