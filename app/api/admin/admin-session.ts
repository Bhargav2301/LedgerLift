import { getChatGPTUser } from "../../chatgpt-auth";
import { bootstrapOrFindMember } from "../../directory";

export async function adminSession(){
  const identity=await getChatGPTUser();
  if(!identity)return {error:Response.json({error:"Authentication required"},{status:401})};
  const member=await bootstrapOrFindMember(identity);
  if(!member||member.status!=="active"||member.role!=="admin")return {error:Response.json({error:"Administrator access required"},{status:403})};
  return {identity,member};
}
