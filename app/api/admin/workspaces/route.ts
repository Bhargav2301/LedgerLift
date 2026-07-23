import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "../../../../db";
import { auditEvents, users, workspaces } from "../../../../db/schema";
import { normalizeCompanySettings } from "../../../company-settings";
import { enforceRateLimit, operationalLog } from "../../../production-controls";
import { adminSession } from "../admin-session";

export async function GET(){
  const session=await adminSession();if("error" in session)return session.error;
  const db=await getDb();
  const [workspaceRows,userRows]=await Promise.all([
    db.select().from(workspaces).orderBy(workspaces.name),
    db.select({workspaceId:users.workspaceId,status:users.status}).from(users),
  ]);
  return Response.json({workspaces:workspaceRows.map(workspace=>({
    ...workspace,
    memberCount:userRows.filter(user=>user.workspaceId===workspace.id).length,
    activeMemberCount:userRows.filter(user=>user.workspaceId===workspace.id&&user.status==="active").length,
  }))});
}

export async function PATCH(request:Request){
  const session=await adminSession();if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"workspace.settings.update",session.member.id,60,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {id?:string;company?:Record<string,unknown>};
  const id=String(payload.id||"");if(!id)return Response.json({error:"Workspace id is required"},{status:400});
  let values;
  try{values=normalizeCompanySettings(payload.company||{});}catch(error){return Response.json({error:error instanceof Error?error.message:"Company settings are invalid"},{status:400});}
  const db=await getDb();
  const [workspace]=await db.select({id:workspaces.id}).from(workspaces).where(eq(workspaces.id,id)).limit(1);
  if(!workspace)return Response.json({error:"Workspace was not found"},{status:404});
  const [conflict]=await db.select({id:workspaces.id}).from(workspaces).where(and(eq(workspaces.name,values.name),ne(workspaces.id,id))).limit(1);
  if(conflict)return Response.json({error:"That workspace name is already in use. Choose a different name."},{status:409});
  try{await db.update(workspaces).set({...values,updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(workspaces.id,id));}
  catch(error){if(/unique|constraint/i.test(String(error)))return Response.json({error:"That workspace name is already in use. Choose a different name."},{status:409});throw error;}
  await db.insert(auditEvents).values({
    actorEmail:session.member.email,action:"workspace.settings_updated",targetType:"workspace",targetId:id,
    metadata:JSON.stringify({fields:Object.keys(values),retentionDays:values.retentionDays}),
  });
  operationalLog("workspace.settings_updated","info",{actor:session.member.email,workspaceId:id,retentionDays:values.retentionDays});
  const [updated]=await db.select().from(workspaces).where(eq(workspaces.id,id)).limit(1);
  const memberRows=await db.select({status:users.status}).from(users).where(eq(users.workspaceId,id));
  return Response.json({ok:true,workspace:{...updated,memberCount:memberRows.length,activeMemberCount:memberRows.filter(user=>user.status==="active").length}});
}
