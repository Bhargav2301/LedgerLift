import { eq } from "drizzle-orm";
import { getDb } from "../../../../../db";
import { supportTickets } from "../../../../../db/schema";
import { developerSession } from "../../../../developer-access";

export async function GET(request: Request) {
  const session = await developerSession();
  if ("error" in session) return session.error;
  const id = new URL(request.url).searchParams.get("id") || "";
  const db = await getDb();
  const [ticket] = await db
    .select()
    .from(supportTickets)
    .where(eq(supportTickets.id, id))
    .limit(1);
  if (!ticket) {
    return Response.json({ error: "Support ticket was not found" }, { status: 404 });
  }
  if (!ticket.sourceObjectKey || ticket.sourceDeletedAt) {
    return Response.json(
      { error: "The temporary PDF was deleted when this ticket was resolved" },
      { status: 410 },
    );
  }
  const { env } = await import("cloudflare:workers");
  const object = await env.BUCKET?.get(ticket.sourceObjectKey);
  if (!object) {
    return Response.json({ error: "The temporary support PDF is unavailable" }, { status: 404 });
  }
  const safeName = ticket.sourceFileName.replace(/["\r\n]/g, "_");
  return new Response(object.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${safeName}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
