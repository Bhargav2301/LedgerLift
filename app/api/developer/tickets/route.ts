import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "../../../../db";
import {
  auditEvents,
  notifications,
  supportTickets,
  workspaces,
} from "../../../../db/schema";
import { developerSession } from "../../../developer-access";
import { resolvedClientMessage } from "../../../support-tickets";
import {
  enforceRateLimit,
  operationalLog,
  rejectOversizedRequest,
} from "../../../production-controls";

function parseJson(value: string, fallback: unknown = {}) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

async function diagnosticsFor(key: string) {
  const { env } = await import("cloudflare:workers");
  const object = await env.BUCKET?.get(key);
  if (!object) return null;
  return object;
}

export async function GET(request: Request) {
  const session = await developerSession();
  if ("error" in session) return session.error;
  const db = await getDb();
  const url = new URL(request.url);
  const id = url.searchParams.get("id") || "";
  const download = url.searchParams.get("download");

  if (!id) {
    const rows = await db
      .select({
        id: supportTickets.id,
        reference: supportTickets.reference,
        workspaceId: supportTickets.workspaceId,
        workspaceName: workspaces.name,
        reporterEmail: supportTickets.reporterEmail,
        sourceKind: supportTickets.sourceKind,
        sourceId: supportTickets.sourceId,
        sourceFileName: supportTickets.sourceFileName,
        sourceSize: supportTickets.sourceSize,
        failureStage: supportTickets.failureStage,
        subject: supportTickets.subject,
        description: supportTickets.description,
        status: supportTickets.status,
        priority: supportTickets.priority,
        diagnosticSummaryJson: supportTickets.diagnosticSummaryJson,
        sourceDeletedAt: supportTickets.sourceDeletedAt,
        developerNote: supportTickets.developerNote,
        resolutionNote: supportTickets.resolutionNote,
        resolvedBy: supportTickets.resolvedBy,
        resolvedAt: supportTickets.resolvedAt,
        createdAt: supportTickets.createdAt,
        updatedAt: supportTickets.updatedAt,
      })
      .from(supportTickets)
      .innerJoin(workspaces, eq(supportTickets.workspaceId, workspaces.id))
      .orderBy(desc(supportTickets.updatedAt));
    return Response.json(
      {
        tickets: rows.map((row) => ({
          ...row,
          diagnosticSummary: parseJson(row.diagnosticSummaryJson),
          diagnosticSummaryJson: undefined,
          sourceAvailable: !row.sourceDeletedAt,
        })),
      },
      { headers: { "cache-control": "private, no-store" } },
    );
  }

  const [ticket] = await db
    .select({
      ticket: supportTickets,
      workspaceName: workspaces.name,
    })
    .from(supportTickets)
    .innerJoin(workspaces, eq(supportTickets.workspaceId, workspaces.id))
    .where(eq(supportTickets.id, id))
    .limit(1);
  if (!ticket) {
    return Response.json({ error: "Support ticket was not found" }, { status: 404 });
  }
  const diagnostics = await diagnosticsFor(ticket.ticket.diagnosticsObjectKey);
  if (!diagnostics) {
    return Response.json(
      { error: "The diagnostic snapshot is unavailable" },
      { status: 404 },
    );
  }
  if (download === "diagnostics") {
    return new Response(diagnostics.body, {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="${ticket.ticket.reference}-diagnostics.json"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }
  const payload = await diagnostics.json();
  return Response.json(
    {
      ticket: {
        ...ticket.ticket,
        sourceObjectKey: undefined,
        diagnosticsObjectKey: undefined,
        diagnosticSummary: parseJson(ticket.ticket.diagnosticSummaryJson),
        diagnosticSummaryJson: undefined,
        workspaceName: ticket.workspaceName,
        sourceAvailable: !ticket.ticket.sourceDeletedAt,
      },
      diagnostics: payload,
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}

export async function PATCH(request: Request) {
  const session = await developerSession();
  if ("error" in session) return session.error;
  const oversized = rejectOversizedRequest(request, 30_000);
  if (oversized) return oversized;
  const rate = await enforceRateLimit(
    request,
    "developer.support_ticket.update",
    session.member.id,
    120,
    600,
  );
  if (rate instanceof Response) return rate;
  const payload = (await request.json()) as {
    id?: string;
    status?: "in_progress" | "resolved";
    developerNote?: string;
    resolutionNote?: string;
  };
  const id = String(payload.id || "");
  if (!id || !["in_progress", "resolved"].includes(String(payload.status))) {
    return Response.json(
      { error: "Ticket id and a valid status are required" },
      { status: 400 },
    );
  }
  const developerNote = String(payload.developerNote || "").trim().slice(0, 4000);
  const resolutionNote = String(payload.resolutionNote || "").trim().slice(0, 3000);
  if (payload.status === "resolved" && !resolutionNote) {
    return Response.json(
      { error: "Add a client-facing resolution note before closing the ticket" },
      { status: 400 },
    );
  }

  const db = await getDb();
  const [ticket] = await db
    .select()
    .from(supportTickets)
    .where(eq(supportTickets.id, id))
    .limit(1);
  if (!ticket) {
    return Response.json({ error: "Support ticket was not found" }, { status: 404 });
  }

  if (payload.status === "in_progress") {
    await db
      .update(supportTickets)
      .set({
        status: "in_progress",
        developerNote,
        updatedAt: sql`CURRENT_TIMESTAMP`,
      })
      .where(eq(supportTickets.id, ticket.id));
    await db.insert(auditEvents).values({
      actorEmail: session.member.email,
      action: "support_ticket.in_progress",
      targetType: "support_ticket",
      targetId: ticket.id,
      metadata: JSON.stringify({ reference: ticket.reference }),
    });
    return Response.json({ ok: true, status: "in_progress" });
  }

  if (ticket.status === "resolved") {
    return Response.json({ ok: true, status: "resolved", alreadyResolved: true });
  }
  const { env } = await import("cloudflare:workers");
  if (ticket.sourceObjectKey && env.BUCKET) {
    await env.BUCKET.delete(ticket.sourceObjectKey);
  }
  const message = resolvedClientMessage(ticket.reference);
  await db
    .update(supportTickets)
    .set({
      status: "resolved",
      developerNote,
      resolutionNote,
      resolvedBy: session.member.email,
      resolvedAt: sql`CURRENT_TIMESTAMP`,
      sourceDeletedAt: sql`CURRENT_TIMESTAMP`,
      sourceObjectKey: "",
      updatedAt: sql`CURRENT_TIMESTAMP`,
    })
    .where(eq(supportTickets.id, ticket.id));
  await db.insert(notifications).values({
    id: crypto.randomUUID(),
    workspaceId: ticket.workspaceId,
    recipientUserId: ticket.reporterUserId,
    recipientEmail: ticket.reporterEmail,
    ticketId: ticket.id,
    kind: "support_resolved",
    title: "Conversion issue resolved",
    message: `${message} ${resolutionNote}`,
    actionUrl: "/",
  });
  await db.insert(auditEvents).values({
    actorEmail: session.member.email,
    action: "support_ticket.resolved",
    targetType: "support_ticket",
    targetId: ticket.id,
    metadata: JSON.stringify({
      reference: ticket.reference,
      sourcePdfDeleted: true,
      clientNotified: true,
    }),
  });
  operationalLog("support_ticket.resolved", "info", {
    actor: session.member.email,
    ticketId: ticket.id,
    reference: ticket.reference,
    reporter: ticket.reporterEmail,
    sourcePdfDeleted: true,
  });
  return Response.json({
    ok: true,
    status: "resolved",
    sourceDeleted: true,
    clientNotified: true,
  });
}
