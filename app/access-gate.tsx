import Link from "next/link";
import { chatGPTSignOutPath } from "./chatgpt-auth";

export function AccessGate({email,reason="not-invited"}:{email:string;reason?:"not-invited"|"suspended"|"admin-required"}){
  const content={
    "not-invited":{eyebrow:"INVITE REQUIRED",title:"This account has not been invited",body:"LedgerLift is invite-only. Ask your firm administrator to send an invitation to this exact email address."},
    suspended:{eyebrow:"ACCESS SUSPENDED",title:"Your LedgerLift access is paused",body:"Contact your firm administrator if you believe this is a mistake."},
    "admin-required":{eyebrow:"ADMIN ACCESS",title:"You do not have permission to view this page",body:"The user and CA directory is restricted to LedgerLift administrators."},
  }[reason];
  return <main className="auth-shell"><section className="auth-card"><div className="auth-brand"><span className="brand-mark">LL</span><strong>LedgerLift</strong></div><p className="eyebrow">{content.eyebrow}</p><h1>{content.title}</h1><p>{content.body}</p><div className="signed-account"><span>Signed in as</span><strong>{email}</strong></div><div className="auth-actions">{reason==="admin-required"?<Link className="primary" href="/">Return to workspace</Link>:<a className="primary" href={chatGPTSignOutPath("/")}>Use another account</a>}</div></section></main>;
}
