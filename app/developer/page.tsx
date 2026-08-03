import { AccessGate } from "../access-gate";
import { requireMember } from "../directory";
import { isDeveloperEmail } from "../support-tickets";
import DeveloperTicketsClient from "./tickets-client";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function DeveloperPage() {
  const member = await requireMember("/developer");
  if (!member) return <AccessGate email="Authenticated account" />;
  if (member.status !== "active" || !isDeveloperEmail(member.email)) {
    return (
      <main className="developer-denied">
        <section>
          <p className="eyebrow">RESTRICTED MODE</p>
          <h1>Developer access is not enabled for this account</h1>
          <p>Support PDFs and cross-workspace complaint details are protected by a server-side account allowlist.</p>
          <Link href="/">Return to LedgerLift</Link>
        </section>
      </main>
    );
  }
  return (
    <DeveloperTicketsClient
      currentUser={{
        name: member.name,
        email: member.email,
        workspaceName: member.workspaceName,
      }}
    />
  );
}
