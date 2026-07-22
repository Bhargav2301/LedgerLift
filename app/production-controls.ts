import { eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { rateLimitBuckets } from "../db/schema";

type LogLevel="info"|"warn"|"error";
type LogDetails=Record<string,unknown>;

const sensitiveKey=/password|token|secret|authorization|cookie|workbook|base64|rows|source/i;

function safeDetails(value:unknown,depth=0):unknown{
  if(depth>3)return "[truncated]";
  if(Array.isArray(value))return {type:"array",count:value.length};
  if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value as Record<string,unknown>).map(([key,item])=>{
    if(key==="actor"&&typeof item==="string"&&item.includes("@")){const [local,domain]=item.split("@");return [key,`${local.slice(0,1)}***@${domain}`];}
    return [key,sensitiveKey.test(key)?"[redacted]":safeDetails(item,depth+1)];
  }));
  if(typeof value==="string")return value.length>240?`${value.slice(0,240)}…`:value;
  return value;
}

export function operationalLog(event:string,level:LogLevel="info",details:LogDetails={}){
  const entry=JSON.stringify({timestamp:new Date().toISOString(),service:"ledgerlift",level,event,...safeDetails(details) as LogDetails});
  if(level==="error")console.error(entry);else if(level==="warn")console.warn(entry);else console.log(entry);
}

export async function runtimeInfo(){
  let values:{LEDGERLIFT_APP_ENV?:string;LEDGERLIFT_RELEASE?:string}={};
  try{const {env}=await import("cloudflare:workers");values=env;}catch{values={LEDGERLIFT_APP_ENV:process.env.LEDGERLIFT_APP_ENV,LEDGERLIFT_RELEASE:process.env.LEDGERLIFT_RELEASE};}
  const environment=(values.LEDGERLIFT_APP_ENV||"production").toLowerCase();
  return {environment:["development","staging","production"].includes(environment)?environment:"production",release:values.LEDGERLIFT_RELEASE||"unversioned"};
}

function requestAddress(request:Request){return request.headers.get("cf-connecting-ip")||request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||"unknown";}

async function sha256(value:string){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
}

export function rejectOversizedRequest(request:Request,maxBytes:number){
  const size=Number(request.headers.get("content-length")||0);
  if(size>maxBytes){
    operationalLog("request.rejected_oversize","warn",{path:new URL(request.url).pathname,size,maxBytes});
    return Response.json({error:"The request exceeds the permitted size"},{status:413});
  }
  return null;
}

export async function enforceRateLimit(request:Request,scope:string,actor:string,limit:number,windowSeconds:number){
  const now=Date.now(),windowNumber=Math.floor(now/(windowSeconds*1000)),windowStartedAt=new Date(windowNumber*windowSeconds*1000).toISOString(),expiresAt=new Date((windowNumber+1)*windowSeconds*1000).toISOString();
  const id=await sha256(`${scope}:${actor.toLowerCase()}:${requestAddress(request)}:${windowNumber}`),db=await getDb();
  await db.insert(rateLimitBuckets).values({id,scope,count:1,windowStartedAt,expiresAt}).onConflictDoUpdate({target:rateLimitBuckets.id,set:{count:sql`${rateLimitBuckets.count}+1`,updatedAt:sql`CURRENT_TIMESTAMP`}});
  const [bucket]=await db.select({count:rateLimitBuckets.count}).from(rateLimitBuckets).where(eq(rateLimitBuckets.id,id)).limit(1);
  const remaining=Math.max(0,limit-(bucket?.count||1)),retryAfter=Math.max(1,Math.ceil((new Date(expiresAt).getTime()-now)/1000));
  if((bucket?.count||1)>limit){
    operationalLog("security.rate_limit_exceeded","warn",{scope,actorHash:id.slice(0,12),limit,windowSeconds});
    return Response.json({error:"Too many requests. Please try again shortly."},{status:429,headers:{"Retry-After":String(retryAfter),"X-RateLimit-Limit":String(limit),"X-RateLimit-Remaining":"0"}});
  }
  return {remaining,retryAfter};
}
