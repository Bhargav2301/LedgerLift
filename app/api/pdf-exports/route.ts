import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../../../db";
import { auditEvents, pdfDocuments, pdfExportEvents } from "../../../db/schema";
import { memberSession } from "../member-session";
import { enforceRateLimit, operationalLog, rejectOversizedRequest } from "../../production-controls";

const formats=new Set(["pdf","csv","xlsx","docx","txt"]);
const statuses=new Set(["completed","failed"]);

export async function GET(){
  const session=await memberSession();if("error" in session)return session.error;
  const db=await getDb();
  const exports=await db.select().from(pdfExportEvents).where(eq(pdfExportEvents.workspaceId,session.member.workspaceId)).orderBy(desc(pdfExportEvents.createdAt));
  return Response.json({exports});
}

export async function POST(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const oversized=rejectOversizedRequest(request,80_000);if(oversized)return oversized;
  const rate=await enforceRateLimit(request,"pdf_export.create",session.member.id,60,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as Record<string,unknown>,documentId=String(payload.documentId||""),fileName=String(payload.fileName||"").trim().slice(0,240);
  const format=String(payload.format||""),status=String(payload.status||"completed");
  if(!documentId||!fileName||!formats.has(format)||!statuses.has(status))return Response.json({error:"Document, filename, format, and status are required"},{status:400});
  const db=await getDb();
  const [document]=await db.select({id:pdfDocuments.id}).from(pdfDocuments).where(and(eq(pdfDocuments.id,documentId),eq(pdfDocuments.workspaceId,session.member.workspaceId))).limit(1);
  if(!document)return Response.json({error:"PDF document was not found in this workspace"},{status:404});
  const id=crypto.randomUUID(),rowCount=Math.max(0,Number(payload.rowCount)||0);
  await db.insert(pdfExportEvents).values({id,workspaceId:session.member.workspaceId,actorUserId:session.member.id,actorEmail:session.member.email,documentId,fileName,format:format as "pdf"|"csv"|"xlsx"|"docx"|"txt",rowCount,status:status as "completed"|"failed"});
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:`pdf_export.${status}`,targetType:"pdf_document",targetId:documentId,metadata:JSON.stringify({id,fileName,format,rowCount})});
  operationalLog(`pdf_export.${status}`,status==="completed"?"info":"warn",{actor:session.member.email,workspaceId:session.member.workspaceId,documentId,format,rowCount});
  return Response.json({export:{id,fileName,documentId,format,rowCount,status,actorEmail:session.member.email,createdAt:new Date().toISOString()}},{status:201});
}
