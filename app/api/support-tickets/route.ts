import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "../../../db";
import {
  auditEvents,
  conversions,
  pdfDocuments,
  supportTickets,
  workspaces,
} from "../../../db/schema";
import { memberSession } from "../member-session";
import {
  complaintReference,
  type ComplaintSourceKind,
  isComplaintEligible,
  safeDiagnosticText,
} from "../../support-tickets";
import {
  enforceRateLimit,
  operationalLog,
  rejectOversizedRequest,
  runtimeInfo,
} from "../../production-controls";

const SOURCE_KINDS = new Set<ComplaintSourceKind>([
  "bank_conversion",
  "pdf_document",
]);

function parseJson(value: string, fallback: unknown) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function serializeTicket(row: typeof supportTickets.$inferSelect) {
  return {
    id: row.id,
    reference: row.reference,
    sourceKind: row.sourceKind,
    sourceId: row.sourceId,
    sourceFileName: row.sourceFileName,
    failureStage: row.failureStage,
    subject: row.subject,
    description: row.description,
    status: row.status,
    resolutionNote: row.resolutionNote,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function sha256(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function sourceFileFromForm(form: FormData) {
  const value = form.get("sourcePdf");
  return value instanceof File && value.size > 0 ? value : null;
}

export async function GET() {
  const session = await memberSession();
  if ("error" in session) return session.error;
  const db = await getDb();
  const tickets = await db
    .select()
    .from(supportTickets)
    .where(
      and(
        eq(supportTickets.workspaceId, session.member.workspaceId),
        eq(supportTickets.reporterUserId, session.member.id),
      ),
    )
    .orderBy(desc(supportTickets.createdAt));
  return Response.json(
    { tickets: tickets.map(serializeTicket) },
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function POST(request: Request) {
  const session = await memberSession();
  if ("error" in session) return session.error;
  const oversized = rejectOversizedRequest(request, 55 * 1024 * 1024);
  if (oversized) return oversized;
  const rate = await enforceRateLimit(
    request,
    "support_ticket.create",
    session.member.id,
    8,
    3600,
  );
  if (rate instanceof Response) return rate;

  const form = await request.formData();
  const sourceKind = String(form.get("sourceKind") || "") as ComplaintSourceKind;
  const sourceId = String(form.get("sourceId") || "");
  const failureStage = safeDiagnosticText(
    form.get("failureStage"),
    "conversion",
  ).slice(0, 80);
  const subject = safeDiagnosticText(
    form.get("subject"),
    "Conversion failed",
  ).slice(0, 140);
  const description = String(form.get("description") || "").trim().slice(0, 3000);
  const consent = form.get("temporaryRetentionConsent") === "true";
  const sourceFile = sourceFileFromForm(form);

  if (!SOURCE_KINDS.has(sourceKind) || !sourceId || !consent) {
    return Response.json(
      {
        error:
          "A valid failed conversion and temporary PDF-retention consent are required",
      },
      { status: 400 },
    );
  }
  if (
    sourceFile &&
    !(
      sourceFile.type === "application/pdf" ||
      sourceFile.name.toLowerCase().endsWith(".pdf")
    )
  ) {
    return Response.json({ error: "The complaint attachment must be a PDF" }, { status: 400 });
  }
  if (sourceFile && sourceFile.size > 50 * 1024 * 1024) {
    return Response.json({ error: "The complaint PDF must be 50 MB or smaller" }, { status: 400 });
  }

  const db = await getDb();
  const existing = await db
    .select({ id: supportTickets.id, reference: supportTickets.reference })
    .from(supportTickets)
    .where(
      and(
        eq(supportTickets.workspaceId, session.member.workspaceId),
        eq(supportTickets.sourceKind, sourceKind),
        eq(supportTickets.sourceId, sourceId),
        inArray(supportTickets.status, ["open", "in_progress"]),
      ),
    )
    .limit(1);
  if (existing[0]) {
    return Response.json(
      {
        error: `An unresolved complaint already exists for this conversion (${existing[0].reference})`,
        reference: existing[0].reference,
      },
      { status: 409 },
    );
  }

  let sourceSnapshot: Record<string, unknown>;
  let sourceFileName = "";
  let sourceFingerprint = "";
  let sourceSize = 0;
  let retainedPdfBytes: ArrayBuffer | null = null;
  let diagnosticSummary: Record<string, unknown>;

  if (sourceKind === "bank_conversion") {
    const [conversion] = await db
      .select()
      .from(conversions)
      .where(
        and(
          eq(conversions.id, sourceId),
          eq(conversions.workspaceId, session.member.workspaceId),
        ),
      )
      .limit(1);
    if (!conversion) {
      return Response.json(
        { error: "The failed bank conversion was not found in this workspace" },
        { status: 404 },
      );
    }
    const rows = parseJson(conversion.rowsJson, []) as unknown[];
    const warnings = parseJson(conversion.warningsJson, []) as unknown[];
    if (!isComplaintEligible(conversion.status, rows.length)) {
      return Response.json(
        { error: "Only failed or review-blocked conversions can be reported from this workflow" },
        { status: 409 },
      );
    }
    if (!sourceFile) {
      return Response.json(
        { error: "Reattach the original bank-statement PDF to raise this complaint" },
        { status: 400 },
      );
    }
    retainedPdfBytes = await sourceFile.arrayBuffer();
    const fingerprint = await sha256(retainedPdfBytes);
    if (fingerprint !== conversion.fingerprint) {
      return Response.json(
        { error: "The attached PDF does not match the failed conversion" },
        { status: 409 },
      );
    }
    sourceFileName = conversion.sourceFileName;
    sourceFingerprint = conversion.fingerprint;
    sourceSize = sourceFile.size;
    sourceSnapshot = {
      kind: sourceKind,
      conversion: {
        ...conversion,
        rows,
        warnings,
        rowsJson: undefined,
        warningsJson: undefined,
      },
    };
    diagnosticSummary = {
      status: conversion.status,
      bank: conversion.bank,
      period: conversion.period,
      pages: conversion.pages,
      confidence: conversion.confidence,
      rowCount: rows.length,
      scannedPages: conversion.scannedPages,
      warnings,
    };
  } else {
    const [document] = await db
      .select()
      .from(pdfDocuments)
      .where(
        and(
          eq(pdfDocuments.id, sourceId),
          eq(pdfDocuments.workspaceId, session.member.workspaceId),
        ),
      )
      .limit(1);
    if (!document) {
      return Response.json(
        { error: "The failed PDF Tools conversion was not found in this workspace" },
        { status: 404 },
      );
    }
    const tables = parseJson(document.tablesJson, []) as unknown[];
    const warnings = parseJson(document.warningsJson, []) as unknown[];
    const sensitiveKinds = parseJson(document.sensitiveKindsJson, []) as unknown[];
    if (!isComplaintEligible(document.status, tables.length)) {
      return Response.json(
        { error: "Only failed or review-blocked PDF Tools conversions can be reported from this workflow" },
        { status: 409 },
      );
    }
    if (sourceFile) {
      retainedPdfBytes = await sourceFile.arrayBuffer();
      const fingerprint = await sha256(retainedPdfBytes);
      if (fingerprint !== document.fingerprint) {
        return Response.json(
          { error: "The attached PDF does not match the failed conversion" },
          { status: 409 },
        );
      }
      sourceSize = sourceFile.size;
    } else if (document.sourceStored && document.sourceObjectKey) {
      const { env } = await import("cloudflare:workers");
      const stored = await env.BUCKET?.get(document.sourceObjectKey);
      if (stored) {
        retainedPdfBytes = await stored.arrayBuffer();
        sourceSize = document.sourceSize;
      }
    }
    if (!retainedPdfBytes) {
      return Response.json(
        { error: "Attach or load the original PDF before raising this complaint" },
        { status: 400 },
      );
    }
    sourceFileName = document.sourceFileName;
    sourceFingerprint = document.fingerprint;
    sourceSnapshot = {
      kind: sourceKind,
      document: {
        ...document,
        tables,
        warnings,
        sensitiveKinds,
        tablesJson: undefined,
        warningsJson: undefined,
        sensitiveKindsJson: undefined,
        sourceObjectKey: undefined,
      },
    };
    diagnosticSummary = {
      status: document.status,
      pages: document.pages,
      nativePages: document.nativePages,
      scannedPages: document.scannedPages,
      cellConfidence: document.cellConfidence,
      structureConfidence: document.structureConfidence,
      sectionCount: tables.length,
      sensitive: document.sensitive,
      sensitiveKinds,
      warnings,
    };
  }

  const { env } = await import("cloudflare:workers");
  if (!env.BUCKET) {
    return Response.json({ error: "Temporary support storage is unavailable" }, { status: 503 });
  }
  const ticketId = crypto.randomUUID();
  const reference = complaintReference(ticketId);
  const baseKey = `support-tickets/${session.member.workspaceId}/${ticketId}`;
  const sourceObjectKey = `${baseKey}/source.pdf`;
  const diagnosticsObjectKey = `${baseKey}/diagnostics.json`;
  const [workspace] = await db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, session.member.workspaceId))
    .limit(1);
  const runtime = await runtimeInfo();
  const clientContext = parseJson(
    String(form.get("clientContext") || "{}"),
    {},
  ) as Record<string, unknown>;
  const diagnostics = {
    schemaVersion: 1,
    reference,
    capturedAt: new Date().toISOString(),
    runtime,
    workspace,
    reporter: {
      id: session.member.id,
      email: session.member.email,
      name: session.member.name,
      role: session.member.role,
    },
    complaint: { failureStage, subject, description },
    request: {
      userAgent: request.headers.get("user-agent") || "unknown",
      clientContext,
    },
    source: sourceSnapshot,
  };

  try {
    await env.BUCKET.put(sourceObjectKey, retainedPdfBytes, {
      httpMetadata: { contentType: "application/pdf" },
      customMetadata: {
        ticketId,
        reference,
        workspaceId: session.member.workspaceId,
        temporary: "until-resolution",
      },
    });
    await env.BUCKET.put(
      diagnosticsObjectKey,
      JSON.stringify(diagnostics, null, 2),
      {
        httpMetadata: { contentType: "application/json" },
        customMetadata: {
          ticketId,
          reference,
          workspaceId: session.member.workspaceId,
        },
      },
    );
    await db.insert(supportTickets).values({
      id: ticketId,
      reference,
      workspaceId: session.member.workspaceId,
      reporterUserId: session.member.id,
      reporterEmail: session.member.email,
      sourceKind,
      sourceId,
      sourceFileName,
      sourceFingerprint,
      sourceObjectKey,
      diagnosticsObjectKey,
      sourceSize,
      failureStage,
      subject,
      description,
      priority: sourceKind === "bank_conversion" ? "high" : "normal",
      diagnosticSummaryJson: JSON.stringify(diagnosticSummary),
    });
  } catch (error) {
    await env.BUCKET.delete([sourceObjectKey, diagnosticsObjectKey]).catch(() => undefined);
    operationalLog("support_ticket.create_failed", "error", {
      actor: session.member.email,
      workspaceId: session.member.workspaceId,
      sourceKind,
      sourceId,
      error: String(error),
    });
    throw error;
  }

  await db.insert(auditEvents).values({
    actorEmail: session.member.email,
    action: "support_ticket.created",
    targetType: "support_ticket",
    targetId: ticketId,
    metadata: JSON.stringify({
      reference,
      sourceKind,
      sourceId,
      sourceSize,
      temporaryPdfRetention: "until_resolution",
    }),
  });
  operationalLog("support_ticket.created", "warn", {
    actor: session.member.email,
    workspaceId: session.member.workspaceId,
    ticketId,
    reference,
    sourceKind,
    sourceId,
    sourceSize,
  });
  return Response.json(
    {
      ticket: {
        id: ticketId,
        reference,
        status: "open",
        createdAt: new Date().toISOString(),
      },
    },
    { status: 201, headers: { "cache-control": "private, no-store" } },
  );
}
