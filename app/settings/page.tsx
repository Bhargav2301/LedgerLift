import { AccessGate } from "../access-gate";
import { requireMember } from "../directory";
import SettingsClient from "./settings-client";

export const dynamic="force-dynamic";

export default async function SettingsPage(){
  const member=await requireMember("/settings");
  if(!member)return <AccessGate email="Authenticated account"/>;
  if(member.status!=="active")return <AccessGate email={member.email} reason={member.status==="suspended"?"suspended":"not-invited"}/>;
  return <SettingsClient currentUser={{name:member.name,email:member.email,role:member.role,workspaceName:member.workspaceName}}/>;
}
