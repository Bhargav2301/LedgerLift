import { AccessGate } from "./access-gate";
import { requireMember } from "./directory";
import { isDeveloperEmail } from "./support-tickets";
import WorkspaceApp from "./workspace-client";

export const dynamic="force-dynamic";

export default async function Home(){
  const member=await requireMember("/");
  if(!member) return <AccessGate email="Authenticated account"/>;
  if(member.status!=="active") return <AccessGate email={member.email} reason={member.status==="suspended"?"suspended":"not-invited"}/>;
  return <WorkspaceApp currentUser={{name:member.name,email:member.email,role:member.role,workspaceName:member.workspaceName,developerMode:isDeveloperEmail(member.email)}}/>;
}
