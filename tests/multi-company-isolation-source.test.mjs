import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read=path=>readFile(new URL(`../${path}`,import.meta.url),"utf8");

test("member data routes remain scoped to the authenticated workspace",async()=>{
  const [conversions,exports,pdfDocuments,settings]=await Promise.all([
    read("app/api/conversions/route.ts"),
    read("app/api/exports/route.ts"),
    read("app/api/pdf-documents/route.ts"),
    read("app/api/settings/route.ts"),
  ]);
  assert.match(conversions,/eq\(conversions\.workspaceId,session\.member\.workspaceId\)/);
  assert.match(exports,/eq\(exportEvents\.workspaceId,session\.member\.workspaceId\)/);
  assert.match(exports,/outside this workspace/);
  assert.match(pdfDocuments,/eq\(pdfDocuments\.workspaceId,session\.member\.workspaceId\)/);
  assert.match(pdfDocuments,/workspaceId:session\.member\.workspaceId/);
  assert.match(settings,/eq\(users\.id,session\.member\.id\)/);
  assert.match(settings,/eq\(workspaces\.id,session\.member\.workspaceId\)/);
});

test("administrators can edit every account and company without weakening onboarding",async()=>{
  const [users,workspaces,dashboard,directory]=await Promise.all([
    read("app/api/admin/users/route.ts"),
    read("app/api/admin/workspaces/route.ts"),
    read("app/admin/admin-dashboard.tsx"),
    read("app/directory.ts"),
  ]);
  assert.match(users,/adminSession\(\)/);
  assert.match(users,/user\.settings_updated/);
  assert.match(workspaces,/workspace\.settings_updated/);
  assert.match(workspaces,/normalizeCompanySettings/);
  assert.match(dashboard,/setUsers\(current=>current\.map\(user=>user\.workspaceId===updated\.id/);
  assert.match(dashboard,/BroadcastChannel\("ledgerlift-settings"\)/);
  assert.match(directory,/if\(!bootstrapAdminEmail\|\|email!==bootstrapAdminEmail\)/);
  assert.match(directory,/eq\(users\.status,"invited"\)/);
});
