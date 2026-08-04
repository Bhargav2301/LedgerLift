import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { auditEvents, pdfDocuments } from "../../../db/schema";
import { memberSession } from "../member-session";
import { enforceRateLimit, operationalLog, rejectOversizedRequest } from "../../production-controls";
import { validExtractedTables } from "../../general-pdf-validation";

const allowedStatuses=new Set(["Ready","Needs review","Failed"]);
function safeJson(value:string){try{return JSON.parse(value);}catch{return [];}}
function serialize(row:typeof pdfDocuments.$inferSelect){return {...row,tables:safeJson(row.tablesJson),warnings:safeJson(row.warningsJson),sensitiveKinds:safeJson(row.sensitiveKindsJson),tablesJson:undefined,warningsJson:undefined,sensitiveKindsJson:undefined,sourceObjectKey:undefined};}
function sameJson(left:unknown,right:unknown){return JSON.stringify(left)===JSON.stringify(right);}
function validTranscriptionCorrection(current:unknown,incoming:unknown){
  if(!Array.isArray(current)||!Array.isArray(incoming)||current.length!==incoming.length)return false;
  return current.every((before,index)=>{
    const after=incoming[index] as Record<string,unknown>|undefined;
    if(!before||typeof before!=="object"||!after||typeof after!=="object")return false;
    const prior=before as Record<string,unknown>;
    if(prior.kind==="text")return sameJson(prior,after);
    if(prior.kind!=="table"||after.kind!=="table")return false;
    const priorColumns=Array.isArray(prior.columns)?prior.columns:[],nextColumns=Array.isArray(after.columns)?after.columns:[];
    const priorRows=Array.isArray(prior.rows)?prior.rows:[],nextRows=Array.isArray(after.rows)?after.rows:[];
    if(priorColumns.length!==nextColumns.length||priorRows.length!==nextRows.length)return false;
    if(priorRows.some((row,rowIndex)=>!Array.isArray(row)||!Array.isArray(nextRows[rowIndex])||row.length!==(nextRows[rowIndex] as unknown[]).length))return false;
    const editableKeys=new Set(["columns","rows"]);
    const priorStructure=Object.fromEntries(Object.entries(prior).filter(([key])=>!editableKeys.has(key)));
    const nextStructure=Object.fromEntries(Object.entries(after).filter(([key])=>!editableKeys.has(key)));
    return sameJson(priorStructure,nextStructure);
  });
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
  if(!id||!name||!fingerprint||!validExtractedTables(payload.tables))return Response.json({error:"Document id, name, fingerprint, and valid extracted tables are required"},{status:400});
  const status=allowedStatuses.has(String(payload.status))?String(payload.status) as "Ready"|"Needs review"|"Failed":"Needs review";
  const sensitiveKinds=Array.isArray(payload.sensitiveKinds)?payload.sensitiveKinds.map(String).slice(0,10):[];
  const tables=payload.tables as Array<{cellConfidence?:number;structureConfidence?:number;confidence?:number}>;
  const cellConfidence=tables.reduce((sum,item)=>sum+Number(item.cellConfidence??item.confidence??0),0)/Math.max(1,tables.length);
  const structureConfidence=tables.reduce((sum,item)=>sum+Number(item.structureConfidence??item.confidence??0),0)/Math.max(1,tables.length);
  const db=await getDb();
  try{
    await db.insert(pdfDocuments).values({
      id,workspaceId:session.member.workspaceId,ownerUserId:session.member.id,name,
      sourceFileName:String(payload.sourceFileName||`${name}.pdf`).slice(0,240),fingerprint,pages:Number(payload.pages)||0,
      nativePages:Number(payload.nativePages)||0,scannedPages:Number(payload.scannedPages)||0,status,
      cellConfidence,structureConfidence,sensitive:Boolean(payload.sensitive),sensitiveKindsJson:JSON.stringify(sensitiveKinds),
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
  const db=await getDb();
  const [owned]=await db.select().from(pdfDocuments).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),eq(pdfDocuments.id,id))).limit(1);
  if(!owned)return Response.json({error:"PDF document was not found in this workspace"},{status:404});
  const correctionMode=payload.correctionMode==="transcription-only";
  const reviewComplete=payload.reviewComplete===true;
  if(correctionMode&&reviewComplete)return Response.json({error:"Save corrections before completing review"},{status:400});
  if(correctionMode&&payload.tables!==undefined&&!validTranscriptionCorrection(safeJson(owned.tablesJson),payload.tables)){
    return Response.json({error:"Only existing table headers and cells can be corrected. Page text and table structure cannot be changed."},{status:400});
  }
  if(reviewComplete&&(owned.status==="Failed"||!validExtractedTables(safeJson(owned.tablesJson)))){
    return Response.json({error:"A failed or empty extraction cannot be marked reviewed"},{status:400});
  }
  const updates:Record<string,unknown>={updatedAt:sql`CURRENT_TIMESTAMP`};
  if(payload.name!==undefined){const name=String(payload.name).trim().slice(0,180);if(!name)return Response.json({error:"Document name is required"},{status:400});updates.name=name;}
  if(payload.tables!==undefined){if(!validExtractedTables(payload.tables))return Response.json({error:"Extracted tables are invalid or too large"},{status:400});updates.tablesJson=JSON.stringify(payload.tables);}
  if(payload.status!==undefined&&allowedStatuses.has(String(payload.status)))updates.status=String(payload.status);
  if(payload.sensitive!==undefined)updates.sensitive=Boolean(payload.sensitive);
  if(payload.sensitiveKinds!==undefined&&Array.isArray(payload.sensitiveKinds))updates.sensitiveKindsJson=JSON.stringify(payload.sensitiveKinds.map(String).slice(0,10));
  if(payload.cellConfidence!==undefined)updates.cellConfidence=Math.max(0,Math.min(100,Number(payload.cellConfidence)||0));
  if(payload.structureConfidence!==undefined)updates.structureConfidence=Math.max(0,Math.min(100,Number(payload.structureConfidence)||0));
  if(correctionMode){updates.reviewedAt=null;updates.reviewedBy="";}
  if(reviewComplete){updates.reviewedAt=sql`CURRENT_TIMESTAMP`;updates.reviewedBy=session.member.email;updates.status="Ready";}
  await db.update(pdfDocuments).set(updates).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),eq(pdfDocuments.id,id)));
  await db.insert(auditEvents).values({
    actorEmail:session.member.email,
    action:reviewComplete?"pdf_document.review_completed":correctionMode?"pdf_document.transcription_corrected":"pdf_document.updated",
    targetType:"pdf_document",
    targetId:id,
    metadata:reviewComplete?JSON.stringify({reviewedBy:session.member.email}):correctionMode?JSON.stringify({scope:"existing_table_headers_and_cells",reviewInvalidated:true}):"{}",
  });
  const [updated]=await db.select().from(pdfDocuments).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),eq(pdfDocuments.id,id))).limit(1);
  return Response.json({document:serialize(updated)});
}

export async function DELETE(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"pdf_document.delete",session.member.id,30,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {ids?:string[]},ids=(payload.ids||[]).map(String);
  if(!ids.length)return Response.json({error:"Select at least one PDF document"},{status:400});
  const db=await getDb();
  const owned=await db.select({id:pdfDocuments.id,sourceObjectKey:pdfDocuments.sourceObjectKey}).from(pdfDocuments).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),inArray(pdfDocuments.id,ids)));
  const {env}=await import("cloudflare:workers");
  const keys=owned.map(item=>item.sourceObjectKey).filter(Boolean);
  if(keys.length&&env.BUCKET)await env.BUCKET.delete(keys);
  await db.delete(pdfDocuments).where(and(eq(pdfDocuments.workspaceId,session.member.workspaceId),inArray(pdfDocuments.id,ids)));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"pdf_document.deleted",targetType:"pdf_document",targetId:ids.join(","),metadata:JSON.stringify({count:ids.length})});
  return Response.json({ok:true});
}
