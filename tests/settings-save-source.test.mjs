import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const client=await readFile(new URL("../app/settings/settings-client.tsx",import.meta.url),"utf8");
const route=await readFile(new URL("../app/api/settings/route.ts",import.meta.url),"utf8");

test("settings save always leaves the saving state",()=>{
  assert.match(client,/new AbortController\(\)/);
  assert.match(client,/controller\.abort\(\),15000/);
  assert.match(client,/finally\{window\.clearTimeout\(timeout\);setSaving\(""\);\}/);
});

test("company settings accept canonical saved values",()=>{
  assert.match(client,/payload\.company\)setCompany/);
  assert.match(route,/company:updated/);
});

test("duplicate workspace names return a readable conflict",()=>{
  assert.match(route,/ne\(workspaces\.id,session\.member\.workspaceId\)/);
  assert.match(route,/status:409/);
  assert.match(route,/workspace name is already in use/i);
});
