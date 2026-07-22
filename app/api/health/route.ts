import { getDb } from "../../../db";
import { sql } from "drizzle-orm";
import { operationalLog, runtimeInfo } from "../../production-controls";

export const dynamic="force-dynamic";

export async function GET(){
  const started=Date.now(),runtime=await runtimeInfo();
  try{
    const db=await getDb();
    await db.run(sql`select 1 as ok`);
    const latencyMs=Date.now()-started;
    operationalLog("health.check_succeeded","info",{...runtime,latencyMs});
    return Response.json({status:"ok",database:"reachable",...runtime,latencyMs,checkedAt:new Date().toISOString()},{headers:{"Cache-Control":"no-store"}});
  }catch(error){
    operationalLog("health.check_failed","error",{...runtime,error:error instanceof Error?error.message:String(error)});
    return Response.json({status:"degraded",database:"unreachable",...runtime,checkedAt:new Date().toISOString()},{status:503,headers:{"Cache-Control":"no-store"}});
  }
}
