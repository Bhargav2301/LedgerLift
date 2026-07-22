# LedgerLift release checklist

## Automated gate

Run the complete gate with the approved bank-statement corpus:

```bash
npm run release:gate -- /absolute/path/to/sample-pack /absolute/path/to/bob-split-page-statement.pdf
```

The release is blocked if linting, the production build, access-control tests, Excel formula checks, the core corpus, the 20-sample regression pack, or the exact Bank of Baroda reconciliation fails.

## Pre-deployment

- [ ] `LEDGERLIFT_APP_ENV` and `LEDGERLIFT_RELEASE` identify the target environment and release.
- [ ] The target database is isolated from development and staging.
- [ ] `/api/health` reports `ok` and database `reachable`.
- [ ] All regression PDFs are readable approved test data; no damaged sample is waived silently.
- [ ] Administrator sign-in, invite acceptance, suspension, and workspace isolation are verified.
- [ ] Password-protected PDF handling succeeds without persisting the password.
- [ ] Conversion history, archive/restore/delete, review completion, and export blocking work.
- [ ] Saved Excel exports download again and formula-linked Summary, Monthly Analysis, and Top Transactions populate.
- [ ] An administrator backup was downloaded and its manifest count was reviewed.
- [ ] Operations shows current backup status and no unexplained failed jobs.

## Post-deployment

- [ ] Confirm the immutable deployment reached `succeeded`.
- [ ] Check `/api/health` in production.
- [ ] Sign in with an invited non-admin test account and confirm workspace isolation.
- [ ] Process one approved smoke-test statement and verify row count and totals.
- [ ] Confirm structured events appear for auth, conversion persistence, history retrieval, settings, export, and backup.
- [ ] Confirm the prior verified checkpoint remains available for rollback.
