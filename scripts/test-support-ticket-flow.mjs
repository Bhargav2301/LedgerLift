import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare } from "miniflare";

const root = resolve(import.meta.dirname, "..");
const workerRoot = resolve(root, "dist/server");
const migrationsRoot = resolve(root, "drizzle");
const clientEmail = "complaint-client@example.com";
const developerEmail = "bhargavdvs2001@gmail.com";
const clientWorkspaceId = "workspace-client";
const developerWorkspaceId = "workspace-developer";
const clientUserId = "user-client";
const developerUserId = "user-developer";
const conversionId = "conversion-complaint-test";
const pdfBytes = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
);
const fingerprint = createHash("sha256").update(pdfBytes).digest("hex");

const moduleFiles = (await readdir(workerRoot, { recursive: true }))
  .filter((name) => name.endsWith(".js"))
  .sort();
const orderedModules = [
  "index.js",
  ...moduleFiles.filter((name) => name !== "index.js"),
].map((path) => ({ type: "ESModule", path }));
for (const entry of orderedModules) entry.path = resolve(workerRoot, entry.path);

const mf = new Miniflare({
  modules: orderedModules,
  modulesRoot: workerRoot,
  compatibilityDate: "2026-05-22",
  compatibilityFlags: ["nodejs_compat"],
  d1Databases: ["DB"],
  r2Buckets: ["BUCKET"],
  bindings: {
    LEDGERLIFT_ENVIRONMENT: "integration-test",
    LEDGERLIFT_RELEASE: "support-flow",
  },
  serviceBindings: {
    ASSETS: async () => new Response("Not found", { status: 404 }),
  },
});

async function applyMigrations() {
  const db = await mf.getD1Database("DB");
  const names = (await readdir(migrationsRoot))
    .filter((name) => /^\d+.*\.sql$/.test(name))
    .sort();
  for (const name of names) {
    const sql = await readFile(resolve(migrationsRoot, name), "utf8");
    const statements = sql
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter(Boolean);
    for (const statement of statements) await db.prepare(statement).run();
  }
  await db.batch([
    db.prepare("INSERT INTO workspaces (id, name) VALUES (?, ?)").bind(clientWorkspaceId, "Complaint Client CA"),
    db.prepare("INSERT INTO workspaces (id, name) VALUES (?, ?)").bind(developerWorkspaceId, "LedgerLift Developer"),
    db.prepare(
      "INSERT INTO users (id, email, name, role, status, workspace_id) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(clientUserId, clientEmail, "Complaint Client", "manager", "active", clientWorkspaceId),
    db.prepare(
      "INSERT INTO users (id, email, name, role, status, workspace_id) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(developerUserId, developerEmail, "Bhargav", "admin", "active", developerWorkspaceId),
    db.prepare(
      `INSERT INTO conversions (
        id, workspace_id, owner_user_id, name, source_file_name, fingerprint,
        bank, period, pages, confidence, status, rows_json, warnings_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      conversionId,
      clientWorkspaceId,
      clientUserId,
      "Flagged statement",
      "flagged-statement.pdf",
      fingerprint,
      "Synthetic Bank",
      "April 2026",
      1,
      81,
      "Needs review",
      JSON.stringify([
        {
          id: "row-1",
          page: 1,
          date: "01-04-2026",
          narration: "Synthetic flagged row",
          debit: 100,
          credit: 0,
          balance: 900,
          confidence: 81,
          validation: "Review",
          issue: "Synthetic low-confidence row",
        },
      ]),
      JSON.stringify(["Synthetic conversion warning"]),
    ),
  ]);
}

function auth(email) {
  return {
    "oai-authenticated-user-email": email,
    "oai-authenticated-user-full-name": encodeURIComponent(email.split("@")[0]),
    "oai-authenticated-user-full-name-encoding": "percent-encoded-utf-8",
  };
}

function complaintMultipart() {
  const boundary = "----ledgerlift-support-integration";
  const chunks = [];
  const field = (name, value) => {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  };
  field("sourceKind", "bank_conversion");
  field("sourceId", conversionId);
  field("failureStage", "bank-statement extraction");
  field("subject", "Integration complaint");
  field("description", "Verify complaint creation and developer visibility.");
  field("temporaryRetentionConsent", "true");
  field("clientContext", JSON.stringify({ timezone: "Asia/Kolkata" }));
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="sourcePdf"; filename="flagged-statement.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
    ),
    Buffer.from(pdfBytes),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  );
  return {
    body: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

async function json(response) {
  const payload = await response.json();
  assert.ok(response.ok, `${response.status}: ${JSON.stringify(payload)}`);
  return payload;
}

try {
  await applyMigrations();

  const complaint = complaintMultipart();

  const created = await json(
    await mf.dispatchFetch("http://ledgerlift.test/api/support-tickets", {
      method: "POST",
      headers: { ...auth(clientEmail), "content-type": complaint.contentType },
      body: complaint.body,
    }),
  );
  assert.equal(created.ticket.status, "open");
  assert.match(created.ticket.reference, /^LL-\d{8}-[A-F0-9]{8}$/);

  const clientTickets = await json(
    await mf.dispatchFetch("http://ledgerlift.test/api/support-tickets", {
      headers: auth(clientEmail),
    }),
  );
  assert.equal(clientTickets.tickets.length, 1);
  assert.equal(clientTickets.tickets[0].reference, created.ticket.reference);

  const developerListResponse = await mf.dispatchFetch(
    "http://ledgerlift.test/api/developer/tickets",
    { headers: auth(developerEmail) },
  );
  const developerList = await json(developerListResponse);
  assert.equal(developerListResponse.headers.get("cache-control"), "private, no-store");
  assert.equal(developerList.tickets.length, 1);
  assert.equal(developerList.tickets[0].workspaceName, "Complaint Client CA");
  assert.equal(developerList.tickets[0].sourceAvailable, true);

  const ticketId = developerList.tickets[0].id;
  const detail = await json(
    await mf.dispatchFetch(
      `http://ledgerlift.test/api/developer/tickets?id=${encodeURIComponent(ticketId)}`,
      { headers: auth(developerEmail) },
    ),
  );
  assert.equal(detail.ticket.reference, created.ticket.reference);
  assert.equal(detail.diagnostics.source.conversion.rows.length, 1);
  assert.equal(detail.diagnostics.source.conversion.warnings.length, 1);

  const sourceResponse = await mf.dispatchFetch(
    `http://ledgerlift.test/api/developer/tickets/source?id=${encodeURIComponent(ticketId)}`,
    { headers: auth(developerEmail) },
  );
  assert.equal(sourceResponse.status, 200);
  assert.deepEqual(new Uint8Array(await sourceResponse.arrayBuffer()), pdfBytes);

  const resolved = await json(
    await mf.dispatchFetch("http://ledgerlift.test/api/developer/tickets", {
      method: "PATCH",
      headers: { ...auth(developerEmail), "content-type": "application/json" },
      body: JSON.stringify({
        id: ticketId,
        status: "resolved",
        developerNote: "Synthetic reproduction passed.",
        resolutionNote: "The extraction path is ready for another upload.",
      }),
    }),
  );
  assert.equal(resolved.sourceDeleted, true);
  assert.equal(resolved.clientNotified, true);

  const resolvedDetail = await json(
    await mf.dispatchFetch(
      `http://ledgerlift.test/api/developer/tickets?id=${encodeURIComponent(ticketId)}`,
      { headers: auth(developerEmail) },
    ),
  );
  assert.equal(resolvedDetail.ticket.status, "resolved");
  assert.equal(resolvedDetail.ticket.sourceAvailable, false);

  const notifications = await json(
    await mf.dispatchFetch("http://ledgerlift.test/api/notifications", {
      headers: auth(clientEmail),
    }),
  );
  assert.equal(notifications.notifications.length, 1);
  assert.match(notifications.notifications[0].message, /Delete the previous conversion/);

  console.log(
    JSON.stringify({
      created: created.ticket.reference,
      developerVisible: true,
      diagnosticsVisible: true,
      sourcePdfVerified: true,
      resolved: true,
      sourceDeleted: true,
      clientNotified: true,
    }),
  );
} finally {
  await mf.dispose();
}
