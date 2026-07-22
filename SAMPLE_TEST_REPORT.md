# Bank statement regression report

This repository intentionally excludes customer names, account identifiers,
statement filenames, transaction totals, balances, and private PDF fixtures.
Detailed corpus results are retained in the controlled test environment rather
than version control.

## Finding

The extraction algorithms were not the shared failure. The browser build used PDF.js 5 without configuring its module worker URL. PDF.js therefore stopped before opening page 1, and the interface hid the exception behind a generic unsupported-layout message. The supplied failure capture corroborates this: affected files showed 0 pages, not merely 0 transactions.

## Fix

- Bundle the PDF.js worker with the application and assign its emitted URL before `getDocument`.
- Remove the obsolete `disableWorker` option.
- Preserve the actual exception in each failed statement's diagnostics.
- Release each PDF document after extraction to prevent memory growth during multi-file batches.
- Fail production builds when either the worker asset or its client wiring is missing.

## Corpus results

The configured private corpus passed its extraction and structural validation
gates. Exact expectations are supplied through ignored JSON manifests at test
time; no customer-derived measurements are published here.

## Remaining limitation

Image-only statements are identified as OCR-required rather than browser
processing failures. OCR is not implemented in this release.

The hosted production bundle contains the emitted PDF worker and a build-time regression check. The agent-preview browser was unavailable in the test environment, so interactive file-chooser replay could not be completed there; corpus extraction and production-bundle verification were completed independently.
