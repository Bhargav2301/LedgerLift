import { eq, sql } from "drizzle-orm";
import { getDb } from "../../../../db";
import { auditEvents, users } from "../../../../db/schema";
import { getChatGPTUser } from "../../../chatgpt-auth";
import { bootstrapOrFindMember } from "../../../directory";
import { enforceRateLimit, operationalLog } from "../../../production-controls";

export async function POST(request:Request){
  const identity=await getChatGPTUser();
  if(!identity)return Response.json({error:"Authentication required"},{status:401});
  const admin=await bootstrapOrFindMember(identity);
  if(!admin||admin.role!=="admin"||admin.status!=="active")return Response.json({error:"Administrator access required"},{status:403});
  const rate=await enforceRateLimit(request,"invitation.renew",admin.id,20,3600);if(rate instanceof Response)return rate;
  const {id}=await request.json() as {id?:string};
  if(!id)return Response.json({error:"User id is required"},{status:400});
  const db=await getDb();
  const [invite]=await db.select().from(users).where(eq(users.id,id)).limit(1);
  if(!invite||invite.status!=="invited")return Response.json({error:"Pending invitation not found"},{status:404});
  const token=crypto.randomUUID();
  await db.update(users).set({invitationToken:token,invitedAt:sql`CURRENT_TIMESTAMP`,updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(users.id,id));
  await db.insert(auditEvents).values({actorEmail:admin.email,action:"invitation.renewed",targetType:"user",targetId:id});
  operationalLog("invitation.renewed","info",{actor:admin.email,userId:id});
  return Response.json({invitationUrl:new URL(`/invite/${token}`,request.url).toString()});
}
