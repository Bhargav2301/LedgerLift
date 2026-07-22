import { and, eq } from "drizzle-orm";
import { getDb } from "../../../../db";
import { exportEvents } from "../../../../db/schema";
import { memberSession } from "../../member-session";

export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
  const session=await memberSession();if("error" in session)return session.error;
  const {id}=await params,db=await getDb();
  const [item]=await db.select({fileName:exportEvents.fileName,workbookBase64:exportEvents.workbookBase64}).from(exportEvents).where(and(eq(exportEvents.id,id),eq(exportEvents.workspaceId,session.member.workspaceId))).limit(1);
  if(!item||!item.workbookBase64)return Response.json({error:"Saved workbook not found"},{status:404});
  const binary=atob(item.workbookBase64),bytes=new Uint8Array(binary.length);for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
  return new Response(bytes,{headers:{"content-type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","content-disposition":`attachment; filename="${item.fileName.replace(/["\\\r\n]/g,"_")}"`,"cache-control":"private, no-store"}});
}
