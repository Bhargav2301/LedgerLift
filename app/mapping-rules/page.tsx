import {AccessGate} from "../access-gate";
import {requireMember} from "../directory";
import {isDeveloperEmail} from "../support-tickets";
import MappingRulesClient from "./mapping-rules-client";

export const dynamic="force-dynamic";

export default async function MappingRulesPage(){
  const member=await requireMember("/mapping-rules");
  if(!member)return <AccessGate email="Authenticated account"/>;
  if(member.status!=="active")return <AccessGate email={member.email} reason={member.status==="suspended"?"suspended":"not-invited"}/>;
  return <MappingRulesClient currentUser={{name:member.name,email:member.email,role:member.role,workspaceName:member.workspaceName,developerMode:isDeveloperEmail(member.email)}}/>;
}
