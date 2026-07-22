import { getChatGPTUser } from "../../../chatgpt-auth";
import { acceptInvitation } from "../../../directory";
import { enforceRateLimit, operationalLog } from "../../../production-controls";

export async function POST(request:Request){
  const identity=await getChatGPTUser();
  if(!identity)return Response.json({error:"Authentication required"},{status:401});
  const rate=await enforceRateLimit(request,"invitation.accept",identity.email,10,3600);if(rate instanceof Response)return rate;
  const {token}=await request.json() as {token?:string};
  if(!token)return Response.json({error:"Invitation token is required"},{status:400});
  const member=await acceptInvitation(token,identity);
  if(!member){operationalLog("invitation.accept_failed","warn",{actor:identity.email});return Response.json({error:"This invitation is invalid, expired, or belongs to another email address"},{status:403});}
  operationalLog("invitation.accepted","info",{actor:identity.email,workspaceId:member.workspaceId,userId:member.id});
  return Response.json({ok:true,member});
}
