import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { auditEvents, users, workspaces } from "../db/schema";
import { ChatGPTUser, requireChatGPTUser } from "./chatgpt-auth";
import { operationalLog } from "./production-controls";

export const DIRECTORY_ROLES = ["admin", "operator", "reviewer", "manager"] as const;
export type DirectoryRole = typeof DIRECTORY_ROLES[number];
export type DirectoryStatus = "invited" | "active" | "suspended";

export type MemberSession = {
  id:string;
  email:string;
  name:string;
  designation:string;
  role:DirectoryRole;
  status:DirectoryStatus;
  workspaceId:string;
  workspaceName:string;
};

function normalizeEmail(email:string){ return email.trim().toLowerCase(); }

export async function findMember(email:string):Promise<MemberSession|null>{
  const db=await getDb();
  const [member]=await db.select({
    id:users.id,email:users.email,name:users.name,designation:users.designation,
    role:users.role,status:users.status,workspaceId:users.workspaceId,workspaceName:workspaces.name,
  }).from(users).innerJoin(workspaces,eq(users.workspaceId,workspaces.id)).where(eq(users.email,normalizeEmail(email))).limit(1);
  return member??null;
}

export async function bootstrapOrFindMember(identity:ChatGPTUser):Promise<MemberSession|null>{
  const db=await getDb();
  const email=normalizeEmail(identity.email);
  const {env}=await import("cloudflare:workers");
  const bootstrapAdminEmail=env.LEDGERLIFT_BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const bootstrapWorkspaceName=env.LEDGERLIFT_BOOTSTRAP_WORKSPACE_NAME?.trim()||"LedgerLift Workspace";
  let member=await findMember(email);
  if(member){
    if(bootstrapAdminEmail&&email===bootstrapAdminEmail&&(member.role!=="admin"||member.status!=="active")){
      await db.update(users).set({role:"admin",status:"active",updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(users.id,member.id));
      await db.insert(auditEvents).values({actorEmail:email,action:"directory.owner_repaired",targetType:"user",targetId:member.id});
      const repairedMember=await findMember(email);
      if(!repairedMember) return null;
      member=repairedMember;
    }
    if(member.status==="active"){
      await db.update(users).set({lastActiveAt:sql`CURRENT_TIMESTAMP`,updatedAt:sql`CURRENT_TIMESTAMP`}).where(eq(users.id,member.id));
    }
    operationalLog("auth.session_resolved",member.status==="active"?"info":"warn",{actor:email,userId:member.id,workspaceId:member.workspaceId,role:member.role,status:member.status});
    return member;
  }

  if(!bootstrapAdminEmail||email!==bootstrapAdminEmail){operationalLog("auth.access_denied","warn",{actor:email,reason:"not_invited"});return null;}

  let [workspace]=await db.select().from(workspaces).where(eq(workspaces.name,bootstrapWorkspaceName)).limit(1);
  if(!workspace){
    const workspaceId=crypto.randomUUID();
    await db.insert(workspaces).values({id:workspaceId,name:bootstrapWorkspaceName});
    [workspace]=await db.select().from(workspaces).where(eq(workspaces.id,workspaceId)).limit(1);
  }
  const userId=crypto.randomUUID();
  await db.insert(users).values({
    id:userId,email,name:identity.displayName,designation:"Firm administrator",role:"admin",status:"active",
    workspaceId:workspace.id,acceptedAt:sql`CURRENT_TIMESTAMP`,lastActiveAt:sql`CURRENT_TIMESTAMP`,
  });
  await db.insert(auditEvents).values({actorEmail:email,action:"directory.bootstrap",targetType:"user",targetId:userId});
  operationalLog("auth.owner_bootstrapped","info",{actor:email,userId,workspaceId:workspace.id});
  member=await findMember(email);
  return member;
}

export async function requireMember(returnTo:string):Promise<MemberSession|null>{
  const identity=await requireChatGPTUser(returnTo);
  return bootstrapOrFindMember(identity);
}

export async function requireAdmin(returnTo:string):Promise<MemberSession|null>{
  const member=await requireMember(returnTo);
  return member?.status==="active"&&member.role==="admin"?member:null;
}

export async function acceptInvitation(token:string,identity:ChatGPTUser){
  const db=await getDb(),email=normalizeEmail(identity.email);
  const [invite]=await db.select().from(users).where(and(eq(users.invitationToken,token),eq(users.email,email),eq(users.status,"invited"))).limit(1);
  if(!invite) return null;
  await db.update(users).set({
    status:"active",name:invite.name||identity.displayName,invitationToken:null,
    acceptedAt:sql`CURRENT_TIMESTAMP`,lastActiveAt:sql`CURRENT_TIMESTAMP`,updatedAt:sql`CURRENT_TIMESTAMP`,
  }).where(eq(users.id,invite.id));
  await db.insert(auditEvents).values({actorEmail:email,action:"invitation.accepted",targetType:"user",targetId:invite.id});
  return findMember(email);
}

export function isDirectoryRole(value:string):value is DirectoryRole{
  return (DIRECTORY_ROLES as readonly string[]).includes(value);
}
