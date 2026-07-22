import { AccessGate } from "../access-gate";
import AdminDashboard from "./admin-dashboard";
import { requireMember } from "../directory";

export const dynamic="force-dynamic";

export default async function AdminPage(){
  const member=await requireMember("/admin");
  if(!member)return <AccessGate email="Authenticated account"/>;
  if(member.status!=="active")return <AccessGate email={member.email} reason={member.status==="suspended"?"suspended":"not-invited"}/>;
  if(member.role!=="admin")return <AccessGate email={member.email} reason="admin-required"/>;
  return <AdminDashboard currentUser={{id:member.id,name:member.name,email:member.email,workspaceName:member.workspaceName}}/>;
}
