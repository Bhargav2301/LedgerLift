# LedgerLift release checklist

## Automated gate

Run the complete gate with the approved bank-statement corpus:

```bash
npm run release:gate -- /absolute/path/to/sample-pack /absolute/path/to/bob-split-page-statement.pdf
```

The release is blocked if linting, the production build, access-control tests, Excel formula checks, the core corpus, the 20-sample regression pack, or the exact Bank of Baroda reconciliation fails.

The private Bank of Baroda KN Murali Dhara expectation manifest must assert 971 transactions after excluding the opening B/F row, withdrawals of `3166194.48`, and deposits of `3169537.73`.

## Pre-deployment

- [ ] `LEDGERLIFT_APP_ENV` and `LEDGERLIFT_RELEASE` identify the target environment and release.
- [ ] The target database is isolated from development and staging.
- [ ] `/api/health` reports `ok` and database `reachable`.
- [ ] All regression PDFs are readable approved test data; no damaged sample is waived silently.
- [ ] Administrator sign-in, invite acceptance, suspension, and workspace isolation are verified.
- [ ] Migration `0005_square_infant_terrible.sql` was inspected, backed up, and applied before enabling general PDF persistence.
- [ ] Password-protected PDF handling succeeds without persisting the password.
- [ ] Conversion history, archive/restore/delete, review completion, and export blocking work.
- [ ] The Canara Bank `05-APR-25` overdraft regression retains debit `175.96` and credit `0` through extraction, review, persistence, and Excel.
- [ ] General PDF extraction exports editable worksheets, and PDF Editor V1 can reorder, rotate, remove, and download pages without changing the original.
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
