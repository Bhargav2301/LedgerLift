import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("developer mode is tied to the requested account and enforced server-side", async () => {
  const [access, developerRoute, sourceRoute] = await Promise.all([
    read("app/support-tickets.ts"),
    read("app/api/developer/tickets/route.ts"),
    read("app/api/developer/tickets/source/route.ts"),
  ]);
  assert.match(access, /bhargavdvs2001@gmail\.com/);
  assert.match(access, /isDeveloperEmail/);
  assert.match(developerRoute, /developerSession\(\)/);
  assert.match(sourceRoute, /developerSession\(\)/);
  assert.doesNotMatch(sourceRoute, /memberSession\(\)/);
});

test("complaint creation remains workspace-scoped and verifies the original PDF", async () => {
  const route = await read("app/api/support-tickets/route.ts");
  assert.match(route, /eq\(conversions\.workspaceId, session\.member\.workspaceId\)/);
  assert.match(route, /eq\(pdfDocuments\.workspaceId, session\.member\.workspaceId\)/);
  assert.match(route, /fingerprint !== conversion\.fingerprint/);
  assert.match(route, /fingerprint !== document\.fingerprint/);
  assert.match(route, /temporaryRetentionConsent/);
  assert.match(route, /support-tickets\/\$\{session\.member\.workspaceId\}/);
});

test("resolving a complaint deletes the temporary PDF and notifies its reporter", async () => {
  const route = await read("app/api/developer/tickets/route.ts");
  const deletePosition = route.indexOf("env.BUCKET.delete(ticket.sourceObjectKey)");
  const notificationPosition = route.indexOf("db.insert(notifications)");
  assert.ok(deletePosition >= 0, "temporary PDF deletion is required");
  assert.ok(notificationPosition > deletePosition, "notify only after PDF deletion succeeds");
  assert.match(route, /sourceDeletedAt: sql`CURRENT_TIMESTAMP`/);
  assert.match(route, /resolvedClientMessage/);
  assert.match(route, /clientNotified: true/);
});

test("client complaint UI explains retention and never requests a password", async () => {
  const modal = await read("app/support-complaint.tsx");
  assert.match(modal, /automatically deleted when the developer resolves the ticket/);
  assert.match(modal, /Passwords\s+are never included/);
  assert.match(modal, /temporaryRetentionConsent/);
  assert.match(modal, /response\.status === 409/);
  assert.match(modal, /50 MB or smaller/);
  assert.match(modal, /Cross-tab refresh is opportunistic/);
  assert.doesNotMatch(modal, /type="password"/);
});

test("notification message directs the client to delete and retry", async () => {
  const support = await read("app/support-tickets.ts");
  assert.match(
    support,
    /Delete the previous conversion and upload the original PDF again to retry/,
  );
});

test("successful complaints invalidate stale developer views and ticket APIs are not cached", async () => {
  const [modal, developerClient, developerRoute, clientRoute] = await Promise.all([
    read("app/support-complaint.tsx"),
    read("app/developer/tickets-client.tsx"),
    read("app/api/developer/tickets/route.ts"),
    read("app/api/support-tickets/route.ts"),
  ]);
  assert.match(modal, /ledgerlift-support/);
  assert.match(modal, /ledgerlift:support-ticket-created/);
  assert.match(developerClient, /BroadcastChannel\("ledgerlift-support"\)/);
  assert.match(developerClient, /setInterval\(refreshQuietly, 15_000\)/);
  assert.match(developerClient, /Refresh complaints/);
  assert.match(developerRoute, /cache-control": "private, no-store"/);
  assert.match(clientRoute, /cache-control": "private, no-store"/);
});
