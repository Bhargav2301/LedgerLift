import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { auditEvents, pdfDocuments } from "../../../db/schema";
import { memberSession } from "../member-session";
import { enforceRateLimit, operationalLog, rejectOversizedRequest } from "../../production-controls";

const allowedStatuses=new Set(["Ready","Needs review","Failed"]);
function safeJson(value:string){try{return JSON.parse(value);}catch{return [];}}
function serialize(row:typeof pdfDocuments.$inferSelect){return {...row,tables:safeJson(row.tablesJson),warnings:safeJson(row.warningsJson),tablesJson:undefined,warningsJson:undefined};}
function validTables(value:unknown){
  if(!Array.isArray(value)||value.length>200)return false;
  let rows=0;
  for(const table of value){
    if(!table||typeof table!=="object")return false;
    const item=table as {columns?:unknown;rows?:unknown};
    if(!Array.isArray(item.columns)||item.columns.length>50||!Array.isArray(item.rows))return false;
    rows+=item.rows.length;if(rows>20_000)return false;
  }
  return true;
}

export async function GET(){
  const session=await memberSession();if("error" in session)return session.error;
  const db=await getDb();
  const rows=await db.select().from(pdfDocuments).where(eq(pdfDocuments.workspaceId,session.member.workspaceId)).orderBy(desc(pdfDocuments.updatedAt));
  return Response.json({documents:rows.map(serialize)});
}

export async function POST(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const oversized=rejectOversizedRequest(request,8_000_000);if(oversized)return oversized;
  const rate=await enforceRateLimit(request,"pdf_document.create",session.member.id,30,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as Record<string,unknown>;
  const id=String(payload.id||""),name=String(payload.name||"").trim().slice(0,180),fingerprint=String(payload.fingerprint||"");
  if(!id||!name||!fingerprint||!validTables(payload.tables))return Response.json({error:"Document id, name, fingerprint, and valid extracted tables are required"},{status:400});
  const status=allowedStatuses.has(String(payload.status))?String(payload.status) as "Ready"|"Needs review"|"Failed":"Needs review";
  const db=await getDb();
  try{
    await db.insert(pdfDocuments).values({
      id,workspaceId:session.member.workspaceId,ownerUserId:session.member.id,name,
      sourceFileName:String(payload.sourceFileName||`${name}.pdf`).slice(0,240),fingerprint,pages:Number(payload.pages)||0,
      nativePages:Number(payload.nativePages)||0,scannedPages:Number(payload.scannedPages)||0,status,
      tablesJson:JSON.stringify(payload.tables),warningsJson:JSON.stringify(Array.isArray(payload.warnings)?payload.warnings.slice(0,500):[]),
    });
  }catch(error){if(/unique|constraint/i.test(String(error)))return Response.json({error:"This PDF already exists in the workspace"},{status:409});throw error;}
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"pdf_document.created",targetType:"pdf_document",targetId:id,metadata:JSON.stringify({workspaceId:session.member.workspaceId,name})});
  operationalLog("pdf_document.created","info",{actor:session.member.email,workspaceId:session.member.workspaceId,documentId:id});
  const [created]=await db.select().from(pdfDocuments).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),eq(pdfDocuments.id,id))).limit(1);
  return Response.json({document:serialize(created)},{status:201});
}

export async function PATCH(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const oversized=rejectOversizedRequest(request,8_000_000);if(oversized)return oversized;
  const rate=await enforceRateLimit(request,"pdf_document.update",session.member.id,120,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as Record<string,unknown>,id=String(payload.id||"");
  if(!id)return Response.json({error:"Document id is required"},{status:400});
  const updates:Record<string,unknown>={updatedAt:sql`CURRENT_TIMESTAMP`};
  if(payload.name!==undefined){const name=String(payload.name).trim().slice(0,180);if(!name)return Response.json({error:"Document name is required"},{status:400});updates.name=name;}
  if(payload.tables!==undefined){if(!validTables(payload.tables))return Response.json({error:"Extracted tables are invalid or too large"},{status:400});updates.tablesJson=JSON.stringify(payload.tables);}
  if(payload.status!==undefined&&allowedStatuses.has(String(payload.status)))updates.status=String(payload.status);
  const db=await getDb();
  const [owned]=await db.select({id:pdfDocuments.id}).from(pdfDocuments).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),eq(pdfDocuments.id,id))).limit(1);
  if(!owned)return Response.json({error:"PDF document was not found in this workspace"},{status:404});
  await db.update(pdfDocuments).set(updates).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),eq(pdfDocuments.id,id)));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"pdf_document.updated",targetType:"pdf_document",targetId:id});
  const [updated]=await db.select().from(pdfDocuments).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),eq(pdfDocuments.id,id))).limit(1);
  return Response.json({document:serialize(updated)});
}

export async function DELETE(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"pdf_document.delete",session.member.id,30,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {ids?:string[]},ids=(payload.ids||[]).map(String);
  if(!ids.length)return Response.json({error:"Select at least one PDF document"},{status:400});
  const db=await getDb();
  await db.delete(pdfDocuments).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),inArray(pdfDocuments.id,ids)));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"pdf_document.deleted",targetType:"pdf_document",targetId:ids.join(","),metadata:JSON.stringify({count:ids.length})});
  return Response.json({ok:true});
}
