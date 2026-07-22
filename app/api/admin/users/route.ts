import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "../../../../db";
import { auditEvents, users, workspaces } from "../../../../db/schema";
import { getChatGPTUser } from "../../../chatgpt-auth";
import { bootstrapOrFindMember, isDirectoryRole } from "../../../directory";
import { enforceRateLimit, operationalLog } from "../../../production-controls";

async function adminSession(){
  const identity=await getChatGPTUser();
  if(!identity) return {error:Response.json({error:"Authentication required"},{status:401})};
  const member=await bootstrapOrFindMember(identity);
  if(!member||member.status!=="active"||member.role!=="admin") return {error:Response.json({error:"Administrator access required"},{status:403})};
  return {identity,member};
}

export async function GET(){
  const session=await adminSession(); if("error" in session)return session.error;
  const db=await getDb();
  const directory=await db.select({
    id:users.id,email:users.email,name:users.name,designation:users.designation,phone:users.phone,role:users.role,status:users.status,
    workspaceId:users.workspaceId,workspaceName:workspaces.name,invitedAt:users.invitedAt,acceptedAt:users.acceptedAt,
    lastActiveAt:users.lastActiveAt,createdAt:users.createdAt,updatedAt:users.updatedAt,
  }).from(users).innerJoin(workspaces,eq(users.workspaceId,workspaces.id)).orderBy(desc(users.createdAt));
  return Response.json({users:directory,currentUserId:session.member.id});
}

export async function POST(request:Request){
  const session=await adminSession(); if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"user.invite",session.member.id,20,3600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {email?:string;name?:string;designation?:string;role?:string;workspaceName?:string};
  const email=payload.email?.trim().toLowerCase()??"",name=payload.name?.trim()??"",workspaceName=payload.workspaceName?.trim()??"";
  const designation=payload.designation?.trim()||"Chartered Accountant",role=payload.role?.trim()??"";
  if(!email||!/^\S+@\S+\.\S+$/.test(email))return Response.json({error:"Enter a valid email address"},{status:400});
  if(!name)return Response.json({error:"Name is required"},{status:400});
  if(!workspaceName)return Response.json({error:"CA firm or workspace is required"},{status:400});
  if(!isDirectoryRole(role))return Response.json({error:"Choose a valid role"},{status:400});

  const db=await getDb();
  const [duplicate]=await db.select({id:users.id}).from(users).where(eq(users.email,email)).limit(1);
  if(duplicate)return Response.json({error:"A user with this email already exists"},{status:409});

  let [workspace]=await db.select().from(workspaces).where(eq(workspaces.name,workspaceName)).limit(1);
  if(!workspace){
    const id=crypto.randomUUID();
    await db.insert(workspaces).values({id,name:workspaceName});
    [workspace]=await db.select().from(workspaces).where(eq(workspaces.id,id)).limit(1);
  }
  const id=crypto.randomUUID(),invitationToken=crypto.randomUUID();
  await db.insert(users).values({
    id,email,name,designation,role,status:"invited",workspaceId:workspace.id,invitationToken,
    invitedBy:session.member.email,invitedAt:sql`CURRENT_TIMESTAMP`,
  });
  await db.insert(auditEvents).values({
    actorEmail:session.member.email,action:"user.invited",targetType:"user",targetId:id,
    metadata:JSON.stringify({email,role,workspaceId:workspace.id}),
  });
  operationalLog("user.invited","info",{actor:session.member.email,userId:id,workspaceId:workspace.id,role});
  const now=new Date().toISOString();
  return Response.json({user:{id,email,name,designation,phone:"",role,status:"invited",workspaceId:workspace.id,workspaceName:workspace.name,invitedAt:now,acceptedAt:null,lastActiveAt:null,createdAt:now,updatedAt:now},invitationUrl:new URL(`/invite/${invitationToken}`,request.url).toString()},{status:201});
}

export async function PATCH(request:Request){
  const session=await adminSession(); if("error" in session)return session.error;
  const rate=await enforceRateLimit(request,"user.update",session.member.id,60,600);if(rate instanceof Response)return rate;
  const payload=await request.json() as {id?:string;status?:string;role?:string;name?:string;designation?:string;phone?:string};
  if(!payload.id)return Response.json({error:"User id is required"},{status:400});
  if(payload.id===session.member.id&&payload.status==="suspended")return Response.json({error:"You cannot suspend your own administrator account"},{status:400});
  if(payload.id===session.member.id&&payload.role&&payload.role!=="admin")return Response.json({error:"You cannot remove your own administrator role"},{status:400});
  const updates:{name?:string;designation?:string;phone?:string;status?:"active"|"suspended";role?:"admin"|"operator"|"reviewer"|"manager";updatedAt:ReturnType<typeof sql>}={updatedAt:sql`CURRENT_TIMESTAMP`};
  if(Object.hasOwn(payload,"name")){const name=String(payload.name||"").trim();if(!name)return Response.json({error:"Name is required"},{status:400});updates.name=name;}
  if(Object.hasOwn(payload,"designation"))updates.designation=String(payload.designation||"").trim()||"Chartered Accountant";
  if(Object.hasOwn(payload,"phone"))updates.phone=String(payload.phone||"").trim();
  if(payload.status==="active"||payload.status==="suspended")updates.status=payload.status;
  if(payload.role){if(!isDirectoryRole(payload.role))return Response.json({error:"Choose a valid role"},{status:400});updates.role=payload.role;}
  if(!updates.name&&!updates.designation&&!Object.hasOwn(updates,"phone")&&!updates.status&&!updates.role)return Response.json({error:"No valid change was provided"},{status:400});
  const db=await getDb();
  const [existing]=await db.select({id:users.id}).from(users).where(eq(users.id,payload.id)).limit(1);
  if(!existing)return Response.json({error:"User account was not found"},{status:404});
  await db.update(users).set(updates).where(eq(users.id,payload.id));
  await db.insert(auditEvents).values({actorEmail:session.member.email,action:"user.settings_updated",targetType:"user",targetId:payload.id,metadata:JSON.stringify({fields:Object.keys(payload).filter(key=>key!=="id")})});
  operationalLog("user.settings_updated","info",{actor:session.member.email,userId:payload.id,fields:Object.keys(payload).filter(key=>key!=="id")});
  const [user]=await db.select({
    id:users.id,email:users.email,name:users.name,designation:users.designation,phone:users.phone,role:users.role,status:users.status,
    workspaceId:users.workspaceId,workspaceName:workspaces.name,invitedAt:users.invitedAt,acceptedAt:users.acceptedAt,
    lastActiveAt:users.lastActiveAt,createdAt:users.createdAt,updatedAt:users.updatedAt,
  }).from(users).innerJoin(workspaces,eq(users.workspaceId,workspaces.id)).where(eq(users.id,payload.id)).limit(1);
  return Response.json({ok:true,user});
}
