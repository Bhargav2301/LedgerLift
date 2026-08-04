import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workspace=await readFile(new URL("../app/workspace-client.tsx",import.meta.url),"utf8");
const excel=await readFile(new URL("../app/excel-export.ts",import.meta.url),"utf8");

test("processing queue bars derive their width from live counts",()=>{
  assert.doesNotMatch(workspace,/width:\s*["']42%["']/);
  assert.match(workspace,/queuePercent\(processing\)/);
  assert.match(workspace,/queuePercent\(review\)/);
  assert.match(workspace,/queuePercent\(ready\)/);
});

test("statement review opens on Summary before Transactions",()=>{
  assert.match(workspace,/useState<"summary"\|"transactions">\("summary"\)/);
  assert.match(workspace,/Workbook cover sheet/);
  assert.match(workspace,/Continue to transactions/);
});

test("row review explains and filters flagged transactions",()=>{
  assert.match(workspace,/reviewFlaggedOnly/);
  assert.match(workspace,/Flagged only/);
  assert.match(workspace,/Review color legend/);
  assert.match(workspace,/Review remarks/);
  assert.match(workspace,/Source location: page/);
});

test("all flagged transactions can be accepted in one audited bulk action",()=>{
  assert.match(workspace,/Review all/);
  assert.match(workspace,/Accept & review all/);
  assert.match(workspace,/reviewAction:"bulk_accept_flagged"/);
  assert.match(workspace,/bulkReviewedCount:acceptedCount/);
  assert.match(workspace,/acceptFlaggedRows/);
  assert.match(workspace,/Original confidence scores and review reasons remain recorded/);
});

test("editable review credits flow into the Excel summary",()=>{
  assert.match(workspace,/Exported by/);
  assert.match(workspace,/Reviewed by/);
  assert.match(excel,/identity\.exportedBy/);
  assert.match(excel,/identity\.reviewedBy/);
  assert.match(excel,/Declared Period/);
});
