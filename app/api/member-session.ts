import { getChatGPTUser } from "../chatgpt-auth";
import { bootstrapOrFindMember } from "../directory";

export async function memberSession(){
  const identity=await getChatGPTUser();
  if(!identity) return {error:Response.json({error:"Authentication required"},{status:401})};
  const member=await bootstrapOrFindMember(identity);
  if(!member||member.status!=="active") return {error:Response.json({error:"Active workspace membership required"},{status:403})};
  return {identity,member};
}
