import { getDb } from "../../../../db";
import { auditEvents, conversions, exportEvents, pdfDocuments, pdfExportEvents, users, workspaces } from "../../../../db/schema";
import { getChatGPTUser } from "../../../chatgpt-auth";
import { bootstrapOrFindMember } from "../../../directory";
import { enforceRateLimit, operationalLog, rejectOversizedRequest, runtimeInfo } from "../../../production-controls";

async function adminSession(){
  const identity=await getChatGPTUser();if(!identity)return {error:Response.json({error:"Authentication required"},{status:401})};
  const member=await bootstrapOrFindMember(identity);if(!member||member.status!=="active"||member.role!=="admin")return {error:Response.json({error:"Administrator access required"},{status:403})};
  return {member};
}

async function checksum(value:string){const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");}

export async function GET(request:Request){
  const session=await adminSession();if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"backup.create",session.member.id,6,3600);if(rate instanceof Response)return rate;
  const db=await getDb(),generatedAt=new Date().toISOString(),runtime=await runtimeInfo();
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"backup.created",targetType:"system",targetId:generatedAt,metadata:JSON.stringify({format:"ledgerlift-backup-v1"})});
  const [workspaceRows,userRows,conversionRows,pdfDocumentRows,exportRows,pdfExportRows,auditRows]=await Promise.all([
    db.select().from(workspaces).orderBy(workspaces.createdAt),
    db.select({id:users.id,email:users.email,name:users.name,designation:users.designation,phone:users.phone,role:users.role,status:users.status,workspaceId:users.workspaceId,invitedBy:users.invitedBy,invitedAt:users.invitedAt,acceptedAt:users.acceptedAt,lastActiveAt:users.lastActiveAt,createdAt:users.createdAt,updatedAt:users.updatedAt}).from(users).orderBy(users.createdAt),
    db.select().from(conversions).orderBy(conversions.createdAt),
    db.select().from(pdfDocuments).orderBy(pdfDocuments.createdAt),
    db.select().from(exportEvents).orderBy(exportEvents.createdAt),
    db.select().from(pdfExportEvents).orderBy(pdfExportEvents.createdAt),
    db.select().from(auditEvents).orderBy(auditEvents.createdAt),
  ]);
  const data={workspaces:workspaceRows,users:userRows,conversions:conversionRows,pdfDocuments:pdfDocumentRows,exports:exportRows,pdfExports:pdfExportRows,auditEvents:auditRows};
  const serialized=JSON.stringify(data),digest=await checksum(serialized);
  const snapshot={manifest:{format:"ledgerlift-backup-v1",generatedAt,environment:runtime.environment,release:runtime.release,checksum:`sha256:${digest}`,counts:{workspaces:workspaceRows.length,users:userRows.length,conversions:conversionRows.length,pdfDocuments:pdfDocumentRows.length,exports:exportRows.length,pdfExports:pdfExportRows.length,auditEvents:auditRows.length}},data};
  operationalLog("backup.created","info",{actor:session.member.email,...snapshot.manifest.counts,bytes:serialized.length});
  const date=generatedAt.slice(0,10);
  return new Response(JSON.stringify(snapshot),{headers:{"Content-Type":"application/json; charset=utf-8","Content-Disposition":`attachment; filename="ledgerlift-backup-${date}.json"`,"Cache-Control":"no-store"}});
}

export async function POST(request:Request){
  const session=await adminSession();if("error" in session)return session.error;
  const oversized=rejectOversizedRequest(request,25_000_000);if(oversized)return oversized;
  const rate=await enforceRateLimit(request,"backup.validate",session.member.id,12,3600);if(rate instanceof Response)return rate;
  const snapshot=await request.json() as {manifest?:{format?:string;checksum?:string};data?:Record<string,unknown>};
  if(snapshot.manifest?.format!=="ledgerlift-backup-v1"||!snapshot.data)return Response.json({error:"This is not a supported LedgerLift backup"},{status:400});
  const digest=`sha256:${await checksum(JSON.stringify(snapshot.data))}`;
  const valid=digest===snapshot.manifest.checksum;
  operationalLog("backup.validated",valid?"info":"warn",{actor:session.member.email,valid});
  return Response.json({valid,checksum:digest,restorable:valid,message:valid?"Backup integrity verified. Restore through the controlled operator runbook.":"Backup checksum does not match its contents."},{status:valid?200:422});
}
