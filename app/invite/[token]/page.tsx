import { eq } from "drizzle-orm";
import Link from "next/link";
import { getDb } from "../../../db";
import { users, workspaces } from "../../../db/schema";
import { requireChatGPTUser } from "../../chatgpt-auth";
import InviteAccept from "./invite-accept";

export const dynamic="force-dynamic";

export default async function InvitationPage({params}:{params:Promise<{token:string}>}){
  const {token}=await params;
  const identity=await requireChatGPTUser(`/invite/${encodeURIComponent(token)}`);
  const db=await getDb();
  const [invite]=await db.select({email:users.email,name:users.name,role:users.role,status:users.status,workspaceName:workspaces.name}).from(users).innerJoin(workspaces,eq(users.workspaceId,workspaces.id)).where(eq(users.invitationToken,token)).limit(1);
  const matches=invite?.status==="invited"&&invite.email===identity.email.trim().toLowerCase();
  return <main className="auth-shell"><section className="auth-card invite-card"><div className="auth-brand"><span className="brand-mark">LL</span><strong>LedgerLift</strong></div>{matches?<><p className="eyebrow">PRIVATE INVITATION</p><h1>Join {invite.workspaceName}</h1><p>You have been invited as a <strong>{invite.role}</strong>. LedgerLift will activate access only for <strong>{invite.email}</strong>.</p><div className="inviteee"><span>{invite.name}</span><small>{invite.email}</small></div><InviteAccept token={token}/></>:<><p className="eyebrow">INVITATION UNAVAILABLE</p><h1>This invitation cannot be used</h1><p>It may be expired, already accepted, or assigned to a different signed-in email address.</p><Link className="secondary" href="/">Return to LedgerLift</Link></>}</section></main>;
}
