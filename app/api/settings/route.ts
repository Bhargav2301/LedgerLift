import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { auditEvents, users, workspaces } from "../../../db/schema";
import { memberSession } from "../member-session";
import { enforceRateLimit, operationalLog } from "../../production-controls";

export async function GET(){
  const session=await memberSession();if("error" in session)return session.error;
  const db=await getDb();
  const [user]=await db.select({name:users.name,email:users.email,designation:users.designation,phone:users.phone,role:users.role}).from(users).where(eq(users.id,session.member.id)).limit(1);
  const [company]=await db.select().from(workspaces).where(eq(workspaces.id,session.member.workspaceId)).limit(1);
  return Response.json({profile:user,company});
}

export async function PATCH(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"settings.update",session.member.id,30,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {section?:string;profile?:Record<string,unknown>;company?:Record<string,unknown>};
  const db=await getDb();
  if(payload.section==="profile"){
    const profile=payload.profile||{},name=String(profile.name||"").trim();if(!name)return Response.json({error:"Name is required"},{status:400});
    const designation=String(profile.designation||"").trim()||"Chartered Accountant",phone=String(profile.phone||"").trim();
    await db.update(users).set({name,designation,phone,updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(users.id,session.member.id));
    await db.insert(auditEvents).values({actorEmail:session.member.email,action:"settings.profile_updated",targetType:"user",targetId:session.member.id});
    operationalLog("settings.profile_updated","info",{actor:session.member.email,userId:session.member.id});
    return Response.json({ok:true,profile:{name,email:session.member.email,designation,phone,role:session.member.role}});
  }
  if(payload.section==="company"){
    if(session.member.role!=="admin")return Response.json({error:"Only workspace administrators can update company settings"},{status:403});
    const company=payload.company||{},name=String(company.name||"").trim();if(!name)return Response.json({error:"Workspace name is required"},{status:400});
    const retentionDays=Math.min(3650,Math.max(30,Number(company.retentionDays)||365));
    const [conflict]=await db.select({id:workspaces.id}).from(workspaces).where(and(eq(workspaces.name,name),ne(workspaces.id,session.member.workspaceId))).limit(1);
    if(conflict)return Response.json({error:"That workspace name is already in use. Choose a different name."},{status:409});
    const values={name:name.slice(0,180),legalName:String(company.legalName||"").trim().slice(0,180),address:String(company.address||"").trim().slice(0,500),city:String(company.city||"").trim().slice(0,120),state:String(company.state||"").trim().slice(0,120),postalCode:String(company.postalCode||"").trim().slice(0,24),phone:String(company.phone||"").trim().slice(0,40),website:String(company.website||"").trim().slice(0,240),gstin:String(company.gstin||"").trim().toUpperCase().slice(0,40),exportFooter:(String(company.exportFooter||"").trim()||"Prepared with LedgerLift").slice(0,300),retentionDays,updatedAt:sql`CURRENT_TIMESTAMP`};
    try{await db.update(workspaces).set(values).where(eq(workspaces.id,session.member.workspaceId));}
    catch(error){if(/unique|constraint/i.test(String(error)))return Response.json({error:"That workspace name is already in use. Choose a different name."},{status:409});throw error;}
    await db.insert(auditEvents).values({actorEmail:session.member.email,action:"settings.company_updated",targetType:"workspace",targetId:session.member.workspaceId,metadata:JSON.stringify({retentionDays})});
    operationalLog("settings.company_updated","info",{actor:session.member.email,workspaceId:session.member.workspaceId,retentionDays});
    const [updated]=await db.select().from(workspaces).where(eq(workspaces.id,session.member.workspaceId)).limit(1);
    return Response.json({ok:true,company:updated});
  }
  return Response.json({error:"Choose profile or company settings"},{status:400});
}
