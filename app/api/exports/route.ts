import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { auditEvents, conversions, exportEvents, pdfExportEvents } from "../../../db/schema";
import { memberSession } from "../member-session";
import { enforceRateLimit, operationalLog, rejectOversizedRequest } from "../../production-controls";

export async function GET(){
  const session=await memberSession();if("error" in session)return session.error;
  const db=await getDb();
  const [exports,pdfExports]=await Promise.all([
    db.select({id:exportEvents.id,fileName:exportEvents.fileName,conversionIdsJson:exportEvents.conversionIdsJson,rowCount:exportEvents.rowCount,actorEmail:exportEvents.actorEmail,createdAt:exportEvents.createdAt}).from(exportEvents).where(eq(exportEvents.workspaceId,session.member.workspaceId)).orderBy(desc(exportEvents.createdAt)),
    db.select().from(pdfExportEvents).where(eq(pdfExportEvents.workspaceId,session.member.workspaceId)).orderBy(desc(pdfExportEvents.createdAt)),
  ]);
  const history=[
    ...exports.map(item=>({...item,kind:"bank" as const,format:"xlsx",status:"completed",conversionIds:JSON.parse(item.conversionIdsJson),conversionIdsJson:undefined})),
    ...pdfExports.map(item=>({...item,kind:"pdf-tool" as const,conversionIds:[] as string[]})),
  ].sort((left,right)=>String(right.createdAt).localeCompare(String(left.createdAt)));
  operationalLog("export.history_retrieved","info",{actor:session.member.email,workspaceId:session.member.workspaceId,exports:history.length});
  return Response.json({exports:history});
}

export async function POST(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const oversized=rejectOversizedRequest(request,13_000_000);if(oversized)return oversized;
  const rate=await enforceRateLimit(request,"export.create",session.member.id,20,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {fileName?:string;conversionIds?:string[];rowCount?:number;workbookBase64?:string};
  const conversionIds=(payload.conversionIds||[]).map(String),fileName=String(payload.fileName||"").trim();
  const workbookBase64=String(payload.workbookBase64||"");
  if(!fileName||!conversionIds.length||!workbookBase64)return Response.json({error:"Export file name, conversions, and workbook data are required"},{status:400});
  if(workbookBase64.length>12_000_000||!/^[A-Za-z0-9+/=]+$/.test(workbookBase64))return Response.json({error:"Workbook data is invalid or exceeds the retained export limit"},{status:400});
  const db=await getDb(),id=crypto.randomUUID();
  const owned=await db.select({id:conversions.id}).from(conversions).where(and(eq(conversions.workspaceId,session.member.workspaceId),inArray(conversions.id,conversionIds)));
  if(owned.length!==new Set(conversionIds).size)return Response.json({error:"One or more conversions are outside this workspace"},{status:403});
  await db.insert(exportEvents).values({id,workspaceId:session.member.workspaceId,actorUserId:session.member.id,actorEmail:session.member.email,fileName,conversionIdsJson:JSON.stringify(conversionIds),rowCount:Number(payload.rowCount)||0,workbookBase64});
  await db.update(conversions).set({exportedAt:sql`CURRENT_TIMESTAMP`,updatedAt:sql`CURRENT_TIMESTAMP`}).where(and(eq(conversions.workspaceId,session.member.workspaceId),inArray(conversions.id,conversionIds)));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"export.created",targetType:"export",targetId:id,metadata:JSON.stringify({fileName,conversionIds,rowCount:payload.rowCount||0})});
  operationalLog("export.created","info",{actor:session.member.email,workspaceId:session.member.workspaceId,exportId:id,conversionCount:conversionIds.length,rowCount:Number(payload.rowCount)||0});
  return Response.json({export:{id,fileName,conversionIds,rowCount:Number(payload.rowCount)||0,actorEmail:session.member.email,createdAt:new Date().toISOString()}},{status:201});
}
