import { memberSession } from "./api/member-session";
import { isDeveloperEmail } from "./support-tickets";

export async function developerSession() {
  const session = await memberSession();
  if ("error" in session) return session;
  if (!isDeveloperEmail(session.identity.email)) {
    return {
      error: Response.json(
        { error: "Developer mode is restricted to the LedgerLift developer account" },
        { status: 403 },
      ),
    };
  }
  return session;
}
