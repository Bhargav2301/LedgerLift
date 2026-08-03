import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { getDb } from "../../../../db";
import { auditEvents, conversions, exportEvents, pdfExportEvents, users, workspaces } from "../../../../db/schema";
import { enforceRateLimit, operationalLog, runtimeInfo } from "../../../production-controls";
import { parseTimestamp } from "../../../time";
import { getChatGPTUser } from "../../../chatgpt-auth";
import { bootstrapOrFindMember } from "../../../directory";

async function adminSession(){
  const identity=await getChatGPTUser();
  if(!identity)return {error:Response.json({error:"Authentication required"},{status:401})};
  const member=await bootstrapOrFindMember(identity);
  if(!member||member.status!=="active"||member.role!=="admin")return {error:Response.json({error:"Administrator access required"},{status:403})};
  return {member};
}

function jsonArray(value:string){try{const parsed=JSON.parse(value);return Array.isArray(parsed)?parsed:[];}catch{return [];}}

export async function GET(){
  const session=await adminSession();if("error" in session)return session.error;
  const db=await getDb();
  const [workspaceRows,userRows,conversionRows,exportRows,pdfExportRows,auditRows,lastBackupRows]=await Promise.all([
    db.select().from(workspaces).orderBy(workspaces.name),
    db.select({id:users.id,workspaceId:users.workspaceId,status:users.status}).from(users),
    db.select({id:conversions.id,name:conversions.name,bank:conversions.bank,status:conversions.status,lifecycle:conversions.lifecycle,confidence:conversions.confidence,rowsJson:conversions.rowsJson,warningsJson:conversions.warningsJson,workspaceId:conversions.workspaceId,workspaceName:workspaces.name,ownerEmail:users.email,updatedAt:conversions.updatedAt,createdAt:conversions.createdAt}).from(conversions).innerJoin(workspaces,eq(conversions.workspaceId,workspaces.id)).innerJoin(users,eq(conversions.ownerUserId,users.id)).orderBy(desc(conversions.updatedAt)),
    db.select({id:exportEvents.id,workspaceId:exportEvents.workspaceId,rowCount:exportEvents.rowCount,createdAt:exportEvents.createdAt}).from(exportEvents),
    db.select({id:pdfExportEvents.id,workspaceId:pdfExportEvents.workspaceId,rowCount:pdfExportEvents.rowCount,createdAt:pdfExportEvents.createdAt,status:pdfExportEvents.status}).from(pdfExportEvents),
    db.select().from(auditEvents).orderBy(desc(auditEvents.createdAt)).limit(100),
    db.select({createdAt:auditEvents.createdAt}).from(auditEvents).where(eq(auditEvents.action,"backup.created")).orderBy(desc(auditEvents.createdAt)).limit(1),
  ]);
  const now=Date.now();
  const workspaceHealth=workspaceRows.map(workspace=>{
    const workspaceUsers=userRows.filter(user=>user.workspaceId===workspace.id),workspaceConversions=conversionRows.filter(item=>item.workspaceId===workspace.id),workspaceExports=exportRows.filter(item=>item.workspaceId===workspace.id),workspacePdfExports=pdfExportRows.filter(item=>item.workspaceId===workspace.id);
    const cutoff=now-workspace.retentionDays*86400000;
    return {id:workspace.id,name:workspace.name,status:workspace.status,retentionDays:workspace.retentionDays,users:workspaceUsers.length,activeUsers:workspaceUsers.filter(user=>user.status==="active").length,conversions:workspaceConversions.length,needsReview:workspaceConversions.filter(item=>item.status==="Needs review").length,failed:workspaceConversions.filter(item=>item.status==="Failed"||item.status==="Password required").length,exports:workspaceExports.length+workspacePdfExports.length,eligibleForCleanup:workspaceConversions.filter(item=>item.lifecycle==="archived"&&(parseTimestamp(item.updatedAt)?.getTime()??Number.POSITIVE_INFINITY)<=cutoff).length};
  });
  const totalRows=conversionRows.reduce((sum,item)=>sum+jsonArray(item.rowsJson).length,0);
  const metrics={users:userRows.length,activeUsers:userRows.filter(user=>user.status==="active").length,workspaces:workspaceRows.length,conversions:conversionRows.length,processing:conversionRows.filter(item=>item.status==="Processing").length,needsReview:conversionRows.filter(item=>item.status==="Needs review").length,failed:conversionRows.filter(item=>item.status==="Failed"||item.status==="Password required").length,exports:exportRows.length+pdfExportRows.length,exportRows:[...exportRows,...pdfExportRows].reduce((sum,item)=>sum+item.rowCount,0),totalRows};
  const exceptions=conversionRows.filter(item=>["Needs review","Failed","Password required"].includes(item.status)).slice(0,20).map(item=>({...item,rows:jsonArray(item.rowsJson).length,warnings:jsonArray(item.warningsJson),rowsJson:undefined,warningsJson:undefined}));
  const recent=conversionRows.slice(0,10).map(item=>({...item,rows:jsonArray(item.rowsJson).length,warnings:jsonArray(item.warningsJson),rowsJson:undefined,warningsJson:undefined}));
  const audit=auditRows.map(event=>{let metadata:unknown={};try{metadata=JSON.parse(event.metadata);}catch{}return {...event,metadata};});
  const runtime=await runtimeInfo(),lastBackupAt=lastBackupRows[0]?.createdAt||null,lastBackupTime=parseTimestamp(lastBackupAt)?.getTime(),backupAgeHours=lastBackupTime===undefined?null:Math.max(0,(Date.now()-lastBackupTime)/3600000);
  const readiness={...runtime,database:"Connected",service:"Operational",rateLimiting:"Active",lastBackupAt,backupStatus:backupAgeHours===null?"Not created":backupAgeHours<=168?"Current":"Overdue"};
  operationalLog("operations.dashboard_retrieved","info",{actor:session.member.email,...runtime,exceptions:exceptions.length});
  return Response.json({metrics,workspaceHealth,exceptions,recent,audit,readiness,generatedAt:new Date().toISOString()});
}

export async function POST(request:Request){
  const session=await adminSession();if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"operations.action",session.member.id,60,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {action?:string;workspaceId?:string;retentionDays?:number;conversionId?:string;confirm?:string};
  const db=await getDb();
  if(payload.action==="update_retention"){
    const workspaceId=String(payload.workspaceId||""),retentionDays=Math.min(3650,Math.max(30,Number(payload.retentionDays)||365));
    const [workspace]=await db.select({id:workspaces.id}).from(workspaces).where(eq(workspaces.id,workspaceId)).limit(1);
    if(!workspace)return Response.json({error:"Workspace was not found"},{status:404});
    await db.update(workspaces).set({retentionDays,updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(workspaces.id,workspaceId));
    await db.insert(auditEvents).values({actorEmail:session.member.email,action:"retention.policy_updated",targetType:"workspace",targetId:workspaceId,metadata:JSON.stringify({retentionDays})});
    return Response.json({ok:true,retentionDays});
  }
  if(payload.action==="cleanup_retention"){
    if(payload.confirm!=="DELETE_EXPIRED_ARCHIVED")return Response.json({error:"Cleanup confirmation is required"},{status:400});
    const workspaceId=String(payload.workspaceId||"");
    const [workspace]=await db.select({id:workspaces.id,retentionDays:workspaces.retentionDays}).from(workspaces).where(eq(workspaces.id,workspaceId)).limit(1);
    if(!workspace)return Response.json({error:"Workspace was not found"},{status:404});
    const cutoff=new Date(Date.now()-workspace.retentionDays*86400000).toISOString();
    const expired=await db.select({id:conversions.id}).from(conversions).where(and(eq(conversions.workspaceId,workspaceId),eq(conversions.lifecycle,"archived"),lte(conversions.updatedAt,sql`datetime('now', ${`-${workspace.retentionDays} days`})`)));
    if(expired.length)await db.delete(conversions).where(and(eq(conversions.workspaceId,workspaceId),inArray(conversions.id,expired.map(item=>item.id))));
    await db.insert(auditEvents).values({actorEmail:session.member.email,action:"retention.cleanup_completed",targetType:"workspace",targetId:workspaceId,metadata:JSON.stringify({deleted:expired.length,retentionDays:workspace.retentionDays,cutoff})});
    return Response.json({ok:true,deleted:expired.length});
  }
  if(payload.action==="route_to_review"){
    const conversionId=String(payload.conversionId||"");
    const [conversion]=await db.select({id:conversions.id,workspaceId:conversions.workspaceId}).from(conversions).where(eq(conversions.id,conversionId)).limit(1);
    if(!conversion)return Response.json({error:"Conversion was not found"},{status:404});
    await db.update(conversions).set({status:"Needs review",updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(conversions.id,conversionId));
    await db.insert(auditEvents).values({actorEmail:session.member.email,action:"support.routed_to_review",targetType:"conversion",targetId:conversionId,metadata:JSON.stringify({workspaceId:conversion.workspaceId})});
    return Response.json({ok:true});
  }
  return Response.json({error:"Choose a supported operations action"},{status:400});
}
