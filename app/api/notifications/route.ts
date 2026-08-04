import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { auditEvents, notifications } from "../../../db/schema";
import { memberSession } from "../member-session";
import { enforceRateLimit, rejectOversizedRequest } from "../../production-controls";

export async function GET() {
  const session = await memberSession();
  if ("error" in session) return session.error;
  const db = await getDb();
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.recipientUserId, session.member.id))
    .orderBy(desc(notifications.createdAt))
    .limit(30);
  return Response.json({
    notifications: rows,
    unreadCount: rows.filter((item) => !item.readAt).length,
  });
}

export async function PATCH(request: Request) {
  const session = await memberSession();
  if ("error" in session) return session.error;
  const oversized = rejectOversizedRequest(request, 20_000);
  if (oversized) return oversized;
  const rate = await enforceRateLimit(
    request,
    "notification.read",
    session.member.id,
    120,
    600,
  );
  if (rate instanceof Response) return rate;
  const payload = (await request.json()) as { ids?: string[]; all?: boolean };
  const db = await getDb();
  if (payload.all) {
    await db
      .update(notifications)
      .set({ readAt: sql`CURRENT_TIMESTAMP` })
      .where(
        and(
          eq(notifications.recipientUserId, session.member.id),
          eq(notifications.recipientEmail, session.member.email),
        ),
      );
  } else {
    const ids = (payload.ids || []).map(String).slice(0, 30);
    if (!ids.length) {
      return Response.json({ error: "Select at least one notification" }, { status: 400 });
    }
    await db
      .update(notifications)
      .set({ readAt: sql`CURRENT_TIMESTAMP` })
      .where(
        and(
          eq(notifications.recipientUserId, session.member.id),
          inArray(notifications.id, ids),
        ),
      );
  }
  await db.insert(auditEvents).values({
    actorEmail: session.member.email,
    action: "notification.read",
    targetType: "notification",
    targetId: payload.all ? "all" : (payload.ids || []).join(","),
  });
  return Response.json({ ok: true });
}
