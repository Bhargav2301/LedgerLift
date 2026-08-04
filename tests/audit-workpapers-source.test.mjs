import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";

const read=path=>readFile(new URL(`../${path}`,import.meta.url),"utf8");

test("mapping rules is authenticated, browser-local, bulk enabled, and review gated",async()=>{
  const [page,client,workspace]=await Promise.all([
    read("app/mapping-rules/page.tsx"),
    read("app/mapping-rules/mapping-rules-client.tsx"),
    read("app/workspace-client.tsx"),
  ]);
  assert.match(page,/requireMember\("\/mapping-rules"\)/);
  assert.match(client,/hidden multiple type="file"/);
  assert.match(client,/unresolvedMappings\(mappings\)/);
  assert.match(client,/disabled=\{pending\.length>0/);
  assert.match(client,/buildAuditWorkbook\(template\.bytes,analysis,mappings,formulaOptions\)/);
  assert.match(client,/Formula & lookup options/);
  assert.match(client,/Duplicate Summary/);
  assert.match(client,/Retained review rows/);
  assert.match(client,/formulaOptions/);
  assert.match(client,/stay in this browser session/);
  assert.doesNotMatch(client,/fetch\(/,"spreadsheet contents must not be sent through an application API");
  assert.match(workspace,/href="\/mapping-rules"/);
});

test("product guidance covers template-first mapping and audit workpaper controls",async()=>{
  const [tour,help]=await Promise.all([read("app/product-tour.tsx"),read("app/help/page.tsx")]);
  assert.match(tour,/Start from the final template/);
  assert.match(tour,/Bulk process raw workbooks/);
  assert.match(tour,/Duplicate Summary/);
  assert.match(help,/Prepare audit workpapers from Excel/);
  assert.match(help,/B2B/);
  assert.match(help,/B2C/);
  assert.match(help,/GSTIN checksum validation/);
  assert.match(help,/non-posting/);
});
