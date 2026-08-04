import { eq, sql } from "drizzle-orm";
import { getDb } from "../../../db";
import { auditEvents, users } from "../../../db/schema";
import { memberSession } from "../member-session";
import { isDeveloperEmail } from "../../support-tickets";
import {
  PRODUCT_GUIDE_VERSION,
  eligibleProductGuideTabs,
  parseVisitedProductGuideTabs,
  type ProductGuideRunMode,
  type ProductGuideStatus,
  type ProductGuideTab,
} from "../../product-guide-model";

type GuideRow={
  productGuideVersion:number;
  productGuideStatus:ProductGuideStatus;
  productGuideRunMode:ProductGuideRunMode;
  productGuideVisitedTabsJson:string;
  productGuideAutoStartedAt:string|null;
  productGuideStartedAt:string|null;
  productGuideFinishedAt:string|null;
  productGuideReplayCount:number;
};

async function readGuideRow(userId:string){
  const db=await getDb();
  const [row]=await db.select({
    productGuideVersion:users.productGuideVersion,
    productGuideStatus:users.productGuideStatus,
    productGuideRunMode:users.productGuideRunMode,
    productGuideVisitedTabsJson:users.productGuideVisitedTabsJson,
    productGuideAutoStartedAt:users.productGuideAutoStartedAt,
    productGuideStartedAt:users.productGuideStartedAt,
    productGuideFinishedAt:users.productGuideFinishedAt,
    productGuideReplayCount:users.productGuideReplayCount,
  }).from(users).where(eq(users.id,userId)).limit(1);
  return row as GuideRow|undefined;
}

function responseState(row:GuideRow,eligibleTabs:ProductGuideTab[]){
  const visitedTabs=parseVisitedProductGuideTabs(row.productGuideVisitedTabsJson,eligibleTabs);
  return {
    version:row.productGuideVersion,
    status:row.productGuideStatus,
    runMode:row.productGuideRunMode,
    visitedTabs,
    eligibleTabs,
    shouldAutoStart:!row.productGuideAutoStartedAt,
    startedAt:row.productGuideStartedAt,
    finishedAt:row.productGuideFinishedAt,
    replayCount:row.productGuideReplayCount,
  };
}

async function recordEvent(actorEmail:string,userId:string,action:string,metadata:Record<string,unknown>={}){
  const db=await getDb();
  await db.insert(auditEvents).values({
    actorEmail,
    action,
    targetType:"user",
    targetId:userId,
    metadata:JSON.stringify(metadata),
  });
}

export async function GET(){
  const session=await memberSession();if("error" in session)return session.error;
  const row=await readGuideRow(session.member.id);
  if(!row)return Response.json({error:"Product guide progress was not found"},{status:404});
  const eligibleTabs=eligibleProductGuideTabs(session.member.role,isDeveloperEmail(session.member.email));
  return Response.json({guide:responseState(row,eligibleTabs)},{headers:{"Cache-Control":"no-store"}});
}

export async function POST(request:Request){
  const session=await memberSession();if("error" in session)return session.error;
  const db=await getDb();
  const eligibleTabs=eligibleProductGuideTabs(session.member.role,isDeveloperEmail(session.member.email));
  const body=await request.json().catch(()=>({})) as {action?:string;tab?:string};
  const row=await readGuideRow(session.member.id);
  if(!row)return Response.json({error:"Product guide progress was not found"},{status:404});

  if(body.action==="start_auto"){
    if(!row.productGuideAutoStartedAt){
      await db.update(users).set({
        productGuideVersion:PRODUCT_GUIDE_VERSION,
        productGuideStatus:"active",
        productGuideRunMode:"auto",
        productGuideVisitedTabsJson:"[]",
        productGuideAutoStartedAt:sql`CURRENT_TIMESTAMP`,
        productGuideStartedAt:sql`CURRENT_TIMESTAMP`,
        productGuideFinishedAt:null,
        updatedAt:sql`CURRENT_TIMESTAMP`,
      }).where(eq(users.id,session.member.id));
      await recordEvent(session.member.email,session.member.id,"product_guide.auto_started",{version:PRODUCT_GUIDE_VERSION});
    }
  }else if(body.action==="start_replay"){
    await db.update(users).set({
      productGuideVersion:PRODUCT_GUIDE_VERSION,
      productGuideStatus:"active",
      productGuideRunMode:"manual",
      productGuideVisitedTabsJson:"[]",
      productGuideAutoStartedAt:row.productGuideAutoStartedAt??sql`CURRENT_TIMESTAMP`,
      productGuideStartedAt:sql`CURRENT_TIMESTAMP`,
      productGuideFinishedAt:null,
      productGuideReplayCount:sql`${users.productGuideReplayCount} + 1`,
      updatedAt:sql`CURRENT_TIMESTAMP`,
    }).where(eq(users.id,session.member.id));
    await recordEvent(session.member.email,session.member.id,"product_guide.replayed",{version:PRODUCT_GUIDE_VERSION,replayCount:row.productGuideReplayCount+1});
  }else if(body.action==="visit_tab"){
    if(!eligibleTabs.includes(body.tab as ProductGuideTab))return Response.json({error:"Unknown or unavailable guide tab"},{status:400});
    const visited=new Set(parseVisitedProductGuideTabs(row.productGuideVisitedTabsJson,eligibleTabs));
    visited.add(body.tab as ProductGuideTab);
    const visitedTabs=eligibleTabs.filter(tab=>visited.has(tab));
    const completed=eligibleTabs.every(tab=>visited.has(tab));
    await db.update(users).set({
      productGuideStatus:completed?"completed":"active",
      productGuideVisitedTabsJson:JSON.stringify(visitedTabs),
      productGuideFinishedAt:completed?sql`CURRENT_TIMESTAMP`:null,
      updatedAt:sql`CURRENT_TIMESTAMP`,
    }).where(eq(users.id,session.member.id));
    if(completed)await recordEvent(session.member.email,session.member.id,"product_guide.completed",{version:PRODUCT_GUIDE_VERSION,runMode:row.productGuideRunMode,tabs:visitedTabs.length});
  }else if(body.action==="skip"){
    await db.update(users).set({
      productGuideStatus:"skipped",
      productGuideAutoStartedAt:row.productGuideAutoStartedAt??sql`CURRENT_TIMESTAMP`,
      productGuideFinishedAt:sql`CURRENT_TIMESTAMP`,
      updatedAt:sql`CURRENT_TIMESTAMP`,
    }).where(eq(users.id,session.member.id));
    await recordEvent(session.member.email,session.member.id,"product_guide.skipped",{version:PRODUCT_GUIDE_VERSION,visitedTabs:parseVisitedProductGuideTabs(row.productGuideVisitedTabsJson,eligibleTabs).length});
  }else{
    return Response.json({error:"Unsupported product guide action"},{status:400});
  }

  const updated=await readGuideRow(session.member.id);
  if(!updated)return Response.json({error:"Product guide progress could not be reloaded"},{status:500});
  return Response.json({guide:responseState(updated,eligibleTabs)},{headers:{"Cache-Control":"no-store"}});
}
