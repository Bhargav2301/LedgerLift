import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const [sampleFolderArg,bobStatementArg]=process.argv.slice(2);
if(!sampleFolderArg)throw new Error("Usage: npm run release:gate -- <sample-pdf-folder> [bob-split-page-statement.pdf]");
const sampleFolder=resolve(sampleFolderArg);
if(!existsSync(sampleFolder))throw new Error(`Sample folder not found: ${sampleFolder}`);

const gates=[
  ["Lint",["run","lint"]],
  ["Application and access tests",["test"]],
  ["Formula-linked Excel export",["run","test:excel-export"]],
  ["Core bank corpus",["run","test:samples","--",sampleFolder]],
  ["20-sample regression pack",["run","test:new-samples","--",sampleFolder]],
];
if(bobStatementArg)gates.push(["Split-page Bank of Baroda reconciliation",["run","test:bob-split-date","--",resolve(bobStatementArg)]]);

const startedAt=new Date().toISOString(),results=[];
for(const [name,args] of gates){
  const started=Date.now();
  console.log(`\n[release gate] ${name}`);
  const result=spawnSync("npm",args,{stdio:"inherit",env:process.env});
  results.push({name,passed:result.status===0,durationMs:Date.now()-started});
  if(result.status!==0){
    console.error(JSON.stringify({status:"blocked",startedAt,failedGate:name,results}));
    process.exit(result.status||1);
  }
}
console.log(JSON.stringify({status:"passed",startedAt,completedAt:new Date().toISOString(),results}));
