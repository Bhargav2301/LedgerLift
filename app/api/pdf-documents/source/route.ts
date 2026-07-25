import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../../../../db";
import { auditEvents, pdfDocuments } from "../../../../db/schema";
import { memberSession } from "../../member-session";
import { enforceRateLimit, rejectOversizedRequest } from "../../../production-controls";

async function ownedDocument(id:string,workspaceId:string){
  const db=await getDb();
  const [document]=await db.select().from(pdfDocuments).where(and(eq(pdfDocuments.id,id),eq(pdfDocuments.workspaceId,workspaceId))).limit(1);
  return {db,document};
}
async function sourceBucket(){const {env}=await import("cloudflare:workers");return env.BUCKET;}

export async function GET(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const id=new URL(request.url).searchParams.get("id")||"";
  const {document}=await ownedDocument(id,session.member.workspaceId);
  if(!document||!document.sourceStored||!document.sourceObjectKey)return Response.json({error:"Stored source PDF was not found"},{status:404});
  const bucket=await sourceBucket();
  if(!bucket)return Response.json({error:"Source storage is unavailable"},{status:503});
  const object=await bucket.get(document.sourceObjectKey);
  if(!object)return Response.json({error:"Stored source PDF was not found"},{status:404});
  return new Response(object.body,{headers:{
    "content-type":"application/pdf",
    "content-disposition":`inline; filename="${document.sourceFileName.replace(/["\r\n]/g,"_")}"`,
    "cache-control":"private, no-store",
    "x-content-type-options":"nosniff",
  }});
}

export async function PUT(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const oversized=rejectOversizedRequest(request,55*1024*1024);if(oversized)return oversized;
  const rate=await enforceRateLimit(request,"pdf_source.store",session.member.id,20,600);if(rate instanceof Response)return rate;
  const bucket=await sourceBucket();
  if(!bucket)return Response.json({error:"Source storage is unavailable"},{status:503});
  const form=await request.formData(),id=String(form.get("documentId")||""),file=form.get("file");
  if(!(file instanceof File)||file.type!=="application/pdf"||file.size>50*1024*1024)return Response.json({error:"A PDF no larger than 50 MB is required"},{status:400});
  const {db,document}=await ownedDocument(id,session.member.workspaceId);
  if(!document)return Response.json({error:"PDF document was not found in this workspace"},{status:404});
  const bytes=await file.arrayBuffer(),digest=await crypto.subtle.digest("SHA-256",bytes);
  const hash=Array.from(new Uint8Array(digest)).map(value=>value.toString(16).padStart(2,"0")).join("");
  if(hash!==document.fingerprint)return Response.json({error:"The uploaded source does not match this extraction"},{status:409});
  const key=`workspaces/${session.member.workspaceId}/pdf-sources/${document.id}.pdf`;
  await bucket.put(key,bytes,{httpMetadata:{contentType:"application/pdf"},customMetadata:{documentId:document.id,workspaceId:session.member.workspaceId}});
  await db.update(pdfDocuments).set({sourceStored:true,sourceObjectKey:key,sourceSize:file.size,updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(pdfDocuments.id,document.id));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"pdf_source.stored",targetType:"pdf_document",targetId:document.id,metadata:JSON.stringify({bytes:file.size})});
  return Response.json({sourceStored:true,sourceSize:file.size});
}

export async function DELETE(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const id=new URL(request.url).searchParams.get("id")||"";
  const {db,document}=await ownedDocument(id,session.member.workspaceId);
  if(!document)return Response.json({error:"PDF document was not found in this workspace"},{status:404});
  const bucket=await sourceBucket();
  if(document.sourceObjectKey&&bucket)await bucket.delete(document.sourceObjectKey);
  await db.update(pdfDocuments).set({sourceStored:false,sourceObjectKey:"",sourceSize:0,updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(pdfDocuments.id,document.id));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"pdf_source.deleted",targetType:"pdf_document",targetId:document.id});
  return Response.json({sourceStored:false});
}
