import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { auditEvents, conversions } from "../../../db/schema";
import { memberSession } from "../member-session";
import { enforceRateLimit, operationalLog, rejectOversizedRequest } from "../../production-controls";

const allowedStatuses=new Set(["Ready","Needs review","Processing","Password required","Failed"]);
const allowedLifecycles=new Set(["active","archived"]);

function safeJson(value:string,fallback:unknown[]=[]){try{return JSON.parse(value);}catch{return fallback;}}
function serialize(row:typeof conversions.$inferSelect){return {...row,rows:safeJson(row.rowsJson),warnings:safeJson(row.warningsJson),rowsJson:undefined,warningsJson:undefined};}

export async function GET(){
  const session=await memberSession();if("error" in session)return session.error;
  const db=await getDb();
  const rows=await db.select().from(conversions).where(eq(conversions.workspaceId,session.member.workspaceId)).orderBy(desc(conversions.updatedAt));
  operationalLog("history.retrieved","info",{actor:session.member.email,workspaceId:session.member.workspaceId,conversions:rows.length});
  return Response.json({conversions:rows.map(serialize)});
}

export async function POST(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const oversized=rejectOversizedRequest(request,8_000_000);if(oversized)return oversized;
  const rate=await enforceRateLimit(request,"conversion.create",session.member.id,30,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as Record<string,unknown>;
  const id=String(payload.id||""),name=String(payload.name||"").trim(),fingerprint=String(payload.fingerprint||"");
  if(!id||!name||!fingerprint)return Response.json({error:"Conversion id, name, and fingerprint are required"},{status:400});
  const status=allowedStatuses.has(String(payload.status))?String(payload.status):"Processing";
  const lifecycle=allowedLifecycles.has(String(payload.lifecycle))?String(payload.lifecycle) as "active"|"archived":"active";
  if(!Array.isArray(payload.rows)||payload.rows.length>10_000)return Response.json({error:"A conversion may contain at most 10,000 transaction rows"},{status:400});
  if(payload.warnings!==undefined&&(!Array.isArray(payload.warnings)||payload.warnings.length>500))return Response.json({error:"Conversion warnings are invalid"},{status:400});
  const db=await getDb();
  try{
    await db.insert(conversions).values({
      id,workspaceId:session.member.workspaceId,ownerUserId:session.member.id,name,
      sourceFileName:String(payload.sourceFileName||`${name}.pdf`),fingerprint,bank:String(payload.bank||"Bank pending detection"),
      period:String(payload.period||"Detected during extraction"),pages:Number(payload.pages)||0,confidence:Number(payload.confidence)||0,
      status,lifecycle,rowsJson:JSON.stringify(payload.rows||[]),warningsJson:JSON.stringify(payload.warnings||[]),
      scannedPages:Number(payload.scannedPages)||0,exportedBy:String(payload.exportedBy||"").trim().slice(0,160),reviewedBy:String(payload.reviewedBy||"").trim().slice(0,160),summaryNote:String(payload.summaryNote||"").trim().slice(0,300),
    });
  }catch(error){
    if(/unique|constraint/i.test(String(error)))return Response.json({error:"This PDF already exists in the workspace"},{status:409});
    throw error;
  }
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"conversion.created",targetType:"conversion",targetId:id,metadata:JSON.stringify({workspaceId:session.member.workspaceId,name})});
  operationalLog("extraction.persisted","info",{actor:session.member.email,workspaceId:session.member.workspaceId,conversionId:id,status,rowCount:payload.rows.length});
  return Response.json({ok:true},{status:201});
}

export async function PATCH(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const oversized=rejectOversizedRequest(request,8_000_000);if(oversized)return oversized;
  const rate=await enforceRateLimit(request,"conversion.update",session.member.id,120,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as Record<string,unknown>;
  const ids=Array.isArray(payload.ids)?payload.ids.map(String):payload.id?[String(payload.id)]:[];
  if(!ids.length)return Response.json({error:"At least one conversion id is required"},{status:400});
  const updates:Record<string,unknown>={updatedAt:sql`CURRENT_TIMESTAMP`};
  if(payload.name!==undefined){const name=String(payload.name).trim().slice(0,180);if(!name)return Response.json({error:"Statement name is required"},{status:400});updates.name=name;}
  if(payload.bank!==undefined)updates.bank=String(payload.bank);
  if(payload.period!==undefined)updates.period=String(payload.period);
  if(payload.exportedBy!==undefined)updates.exportedBy=String(payload.exportedBy).trim().slice(0,160);
  if(payload.reviewedBy!==undefined)updates.reviewedBy=String(payload.reviewedBy).trim().slice(0,160);
  if(payload.summaryNote!==undefined)updates.summaryNote=String(payload.summaryNote).trim().slice(0,300);
  if(payload.pages!==undefined)updates.pages=Number(payload.pages)||0;
  if(payload.confidence!==undefined)updates.confidence=Number(payload.confidence)||0;
  if(payload.scannedPages!==undefined)updates.scannedPages=Number(payload.scannedPages)||0;
  if(payload.status!==undefined&&allowedStatuses.has(String(payload.status)))updates.status=String(payload.status);
  if(payload.lifecycle!==undefined&&allowedLifecycles.has(String(payload.lifecycle)))updates.lifecycle=String(payload.lifecycle);
  if(payload.rows!==undefined){
    if(!Array.isArray(payload.rows)||payload.rows.length>10_000)return Response.json({error:"A conversion may contain at most 10,000 transaction rows"},{status:400});
    updates.rowsJson=JSON.stringify(payload.rows);
  }
  if(payload.warnings!==undefined)updates.warningsJson=JSON.stringify(payload.warnings);
  if(payload.reviewed===true)updates.reviewedAt=sql`CURRENT_TIMESTAMP`;
  if(payload.exported===true)updates.exportedAt=sql`CURRENT_TIMESTAMP`;
  const db=await getDb();
  await db.update(conversions).set(updates).where(and(eq(conversions.workspaceId,session.member.workspaceId),inArray(conversions.id,ids)));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"conversion.updated",targetType:"conversion",targetId:ids.join(","),metadata:JSON.stringify({fields:Object.keys(payload).filter(key=>key!=="rows"),count:ids.length})});
  operationalLog("conversion.updated","info",{actor:session.member.email,workspaceId:session.member.workspaceId,count:ids.length,fields:Object.keys(payload).filter(key=>key!=="rows")});
  return Response.json({ok:true});
}

export async function DELETE(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"conversion.delete",session.member.id,30,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {ids?:string[]};const ids=(payload.ids||[]).map(String);
  if(!ids.length)return Response.json({error:"Select at least one conversion"},{status:400});
  const db=await getDb();
  await db.delete(conversions).where(and(eq(conversions.workspaceId,session.member.workspaceId),inArray(conversions.id,ids)));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"conversion.deleted",targetType:"conversion",targetId:ids.join(","),metadata:JSON.stringify({count:ids.length})});
  operationalLog("conversion.deleted","warn",{actor:session.member.email,workspaceId:session.member.workspaceId,count:ids.length});
  return Response.json({ok:true});
}
