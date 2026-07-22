import { AccessGate } from "../../access-gate";
import { requireMember } from "../../directory";
import OperationsClient from "./operations-client";

export const dynamic="force-dynamic";

export default async function OperationsPage(){
  const member=await requireMember("/admin/operations");
  if(!member)return <AccessGate email="Authenticated account"/>;
  if(member.status!=="active")return <AccessGate email={member.email} reason={member.status==="suspended"?"suspended":"not-invited"}/>;
  if(member.role!=="admin")return <AccessGate email={member.email} reason="admin-required"/>;
  return <OperationsClient currentUser={{name:member.name,email:member.email}}/>;
}
