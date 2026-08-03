"use client";

import { ChangeEvent, DragEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { buildExcelWorkbook } from "./excel-export";
import { extractBankStatement } from "./pdf-extractor";
import { analyzeTransactionPatterns, type PatternSheetId } from "./transaction-patterns";
import NotificationsMenu from "./notifications-menu";
import SupportComplaint from "./support-complaint";
import { isComplaintEligible } from "./support-tickets";
import { createOcrSession } from "./browser-ocr";
import { relativeTimestamp } from "./time";
import { acceptFlaggedRows } from "./review-bulk";
import { announceProductGuideTab } from "./product-guide-events";

type Status = "Ready" | "Needs review" | "Processing" | "Password required" | "Failed";
type Lifecycle = "active" | "archived";
type Txn = {
  id: string; page: number; date: string; valueDate: string; narration: string;
  ref: string; debit: number; credit: number; balance: number; confidence: number;
  validation: "Valid" | "Review"; issue?: string; source?: string;
  reviewedAt?: string; reviewedBy?: string; reviewMethod?: "edited" | "bulk-accepted";
  reviewNote?: string;
};
type Job = {
  id: string; name: string; bank: string; period: string; pages: number;
  confidence: number; status: Status; updated: string; rows: Txn[]; selected?: boolean;
  warnings?: string[]; scannedPages?: number; lifecycle?: Lifecycle; fingerprint?: string;
  sourceBytes?: Uint8Array; sourceFileName?: string;
  exportedAt?: string|null; reviewedAt?:string|null; createdAt?: string; updatedAt?: string;
  exportedBy?:string; reviewedBy?:string; summaryNote?:string;
  ocrProgress?:number;ocrEngine?:string;
};
type ExportEvent={id:string;fileName:string;conversionIds:string[];rowCount:number;actorEmail:string;createdAt:string;kind?:"bank"|"pdf-tool";format?:"xlsx"|"docx"|"pdf"|"csv"|"txt";status?:"completed"|"failed";documentId?:string};
type CompanyIdentity={name?:string;legalName?:string;gstin?:string;exportFooter?:string};
type SummaryDraft={name:string;bank:string;period:string;exportedBy:string;reviewedBy:string;summaryNote:string};

const Icon = ({name, size=18}:{name:string,size?:number}) => {
  const paths:Record<string, React.ReactNode> = {
    grid:<><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
    file:<><path d="M6 2h8l4 4v16H6z"/><path d="M14 2v5h5M9 13h6M9 17h6"/></>,
    export:<><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 14v6h14v-6"/></>,
    shield:<><path d="M12 2 20 5v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z"/><path d="m9 12 2 2 4-5"/></>,
    search:<><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    upload:<><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/></>,
    check:<path d="m5 12 4 4L19 6"/>,
    alert:<><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 17h.01"/></>,
    close:<><path d="m6 6 12 12M18 6 6 18"/></>,
    edit:<><path d="m4 20 4-1 11-11-3-3L5 16z"/><path d="m14 6 3 3"/></>,
    users:<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    lock:<><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></>,
    archive:<><path d="M4 7h16v14H4zM3 3h18v4H3zM9 12h6"/></>,
    restore:<><path d="M4 7h16v14H4zM3 3h18v4H3zM9 12h6"/><path d="m12 18-3-3 3-3M9 15h6"/></>,
    trash:<><path d="M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14M10 11v6M14 11v6"/></>,
    settings:<><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.83 2.83-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21h-4v-.1A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3v-4h.1A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.83-2.83.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3h4v.1A1.7 1.7 0 0 0 15.4 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06 2.83 2.83-.06.06A1.7 1.7 0 0 0 19.4 9c.1.4.3.7.6 1 .3.3.7.4 1.1.4h.1v4h-.1c-.4 0-.8.1-1.1.4-.3.3-.5.6-.6 1.2Z"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
};

function money(value:number){ return value ? value.toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2}) : "—"; }
function jobStatus(job:Job){return job.exportedAt&&job.status==="Ready"?"Exported":job.status;}
function statusAfterReview(rows:Txn[]):Status{return rows.some(row=>row.validation==="Review")?"Needs review":"Ready";}
function emptyReviewCopy(job:Job){
  if(job.warnings?.includes("PDF processing failed before page reading")){
    return {title:"PDF processing failed",body:"The statement could not be opened. Review the diagnostic above and try again."};
  }
  if((job.scannedPages||0)>=Math.max(1,job.pages)){
    return {title:"OCR did not form transaction rows",body:"Text recognition could not map this scan into dated transaction rows. Review the diagnostic above or raise a complaint."};
  }
  return {title:"Transaction layout not recognized",body:"The PDF text is machine-readable, but its header or column layout was not supported. Review the diagnostic above or raise a complaint."};
}
function reviewRemarks(row:Txn){
  const remarks=(row.issue||"").split(";").map(item=>item.trim()).filter(Boolean);
  if(row.confidence<85&&!remarks.some(item=>/confidence/i.test(item)))remarks.unshift(`Confidence ${row.confidence}% is below the 85% review threshold`);
  if(!remarks.length)remarks.push("Reviewer confirmation requested");
  return remarks;
}
function statementDateKey(value:string){
  const match=value.trim().replace(/\s*([/-])\s*/g,"$1").match(/^(\d{1,2})[/-](\d{1,2}|[A-Za-z]{3})[/-](\d{2,4})$/);if(!match)return "";
  const monthNames=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"],month=/^\d+$/.test(match[2])?Number(match[2]):monthNames.indexOf(match[2].toLowerCase())+1;
  const day=Number(match[1]),year=match[3].length===2?2000+Number(match[3]):Number(match[3]);if(!month||month>12||day<1||day>31)return "";
  return `${year.toString().padStart(4,"0")}-${month.toString().padStart(2,"0")}-${day.toString().padStart(2,"0")}`;
}
function bytesToBase64(bytes:Uint8Array){let binary="";for(let offset=0;offset<bytes.length;offset+=32768)binary+=String.fromCharCode(...bytes.subarray(offset,offset+32768));return btoa(binary);}
function isPasswordFailure(error:unknown){
  const detail=error instanceof Error?`${error.name} ${error.message}`:String(error);
  const code=typeof error==="object"&&error!==null&&"code" in error?Number((error as {code?:unknown}).code):0;
  return /password/i.test(detail)||code===1||code===2;
}
async function fileFingerprint(file:File,bytes:Uint8Array){
  if(globalThis.crypto?.subtle){
    const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
    const digest=await globalThis.crypto.subtle.digest("SHA-256",buffer);
    return Array.from(new Uint8Array(digest)).map(value=>value.toString(16).padStart(2,"0")).join("");
  }
  return `${file.name.toLowerCase()}-${file.size}-${file.lastModified}`;
}
export type WorkspaceUser = {
  name:string; email:string; role:"admin"|"operator"|"reviewer"|"manager"; workspaceName:string; developerMode:boolean;
};

export default function WorkspaceApp({currentUser}:{currentUser:WorkspaceUser}){
  const [jobs,setJobs]=useState<Job[]>([]); const [query,setQuery]=useState("");
  const [filter,setFilter]=useState("All statuses"); const [active,setActive]=useState<Job|null>(null);
  const [editing,setEditing]=useState<Txn|null>(null); const [toast,setToast]=useState("");
  const [drag,setDrag]=useState(false); const [view,setView]=useState<Lifecycle>("active");
  const [section,setSection]=useState<"workspace"|"exports">("workspace");const [exports,setExports]=useState<ExportEvent[]>([]);const [exportQuery,setExportQuery]=useState("");
  const [company,setCompany]=useState<CompanyIdentity>({name:currentUser.workspaceName});const [historyLoading,setHistoryLoading]=useState(true);
  const [passwordJobId,setPasswordJobId]=useState<string|null>(null); const [pdfPassword,setPdfPassword]=useState("");
  const [passwordError,setPasswordError]=useState(""); const [unlocking,setUnlocking]=useState(false);
  const [deleteConfirm,setDeleteConfirm]=useState(false); const inputRef=useRef<HTMLInputElement>(null);
  const [previewPage,setPreviewPage]=useState(1);const [reviewQuery,setReviewQuery]=useState("");
  const [reviewDateFrom,setReviewDateFrom]=useState("");const [reviewDateTo,setReviewDateTo]=useState("");
  const [reviewFlaggedOnly,setReviewFlaggedOnly]=useState(false);const [reviewView,setReviewView]=useState<"summary"|"transactions">("summary");
  const [summaryDraft,setSummaryDraft]=useState<SummaryDraft>({name:"",bank:"",period:"",exportedBy:"",reviewedBy:"",summaryNote:""});const [summarySaving,setSummarySaving]=useState(false);
  const [analysisSelections,setAnalysisSelections]=useState<Record<string,PatternSheetId[]>>({});
  const [complaintOpen,setComplaintOpen]=useState(false);
  const [bulkReviewConfirm,setBulkReviewConfirm]=useState(false);const [bulkReviewSaving,setBulkReviewSaving]=useState(false);
  const [clock,setClock]=useState(()=>Date.now());
  const fingerprintsRef=useRef(new Set<string>());
  const activeJobs=useMemo(()=>jobs.filter(j=>(j.lifecycle||"active")==="active"),[jobs]);
  const visibleJobs=useMemo(()=>jobs.filter(j=>(j.lifecycle||"active")===view),[jobs,view]);
  const filtered=useMemo(()=>visibleJobs.filter(j=>(filter==="All statuses"||jobStatus(j)===filter)&&(`${j.name} ${j.bank}`.toLowerCase().includes(query.toLowerCase()))),[visibleJobs,query,filter]);
  const filteredExports=useMemo(()=>exports.filter(item=>`${item.fileName} ${item.actorEmail}`.toLowerCase().includes(exportQuery.toLowerCase())),[exports,exportQuery]);
  const selectedJobs=useMemo(()=>visibleJobs.filter(j=>j.selected),[visibleJobs]);
  const passwordJob=jobs.find(j=>j.id===passwordJobId)||null;
  const processing=activeJobs.filter(j=>j.status==="Processing").length,ready=activeJobs.filter(j=>j.status==="Ready").length, review=activeJobs.filter(j=>j.status==="Needs review").length;
  const queueTotal=Math.max(1,activeJobs.length),queuePercent=(count:number)=>count?Math.min(100,count/queueTotal*100):0;
  const completed=activeJobs.filter(j=>j.status!=="Processing"),avg=completed.reduce((s,j)=>s+j.confidence,0)/Math.max(1,completed.length);
  const reviewRows=useMemo(()=>{
    if(!active)return [];
    const needle=reviewQuery.trim().toLowerCase();
    return active.rows.filter(row=>{
      const dateKey=statementDateKey(row.date),matchesDate=(!reviewDateFrom||!!dateKey&&dateKey>=reviewDateFrom)&&(!reviewDateTo||!!dateKey&&dateKey<=reviewDateTo);
      const searchable=`${row.date} ${row.valueDate} ${row.narration} ${row.ref} ${row.debit} ${row.credit} ${row.balance} page ${row.page}`.toLowerCase();
      return (!reviewFlaggedOnly||row.validation==="Review")&&matchesDate&&(!needle||searchable.includes(needle));
    });
  },[active,reviewQuery,reviewDateFrom,reviewDateTo,reviewFlaggedOnly]);
  const previewRows=useMemo(()=>active?.rows.filter(row=>row.page===previewPage)||[],[active,previewPage]);
  const activeSummary=useMemo(()=>{
    if(!active||!active.rows.length)return {opening:0,credits:0,debits:0,closing:0,calculatedClosing:0,difference:0,creditCount:0,debitCount:0};
    const first=active.rows[0],last=active.rows.at(-1),opening=first.balance-first.credit+first.debit,credits=active.rows.reduce((sum,row)=>sum+row.credit,0),debits=active.rows.reduce((sum,row)=>sum+row.debit,0),closing=last?.balance||0,calculatedClosing=opening+credits-debits;
    return {opening,credits,debits,closing,calculatedClosing,difference:closing-calculatedClosing,creditCount:active.rows.filter(row=>row.credit>0).length,debitCount:active.rows.filter(row=>row.debit>0).length};
  },[active]);
  const activePatterns=useMemo(()=>analyzeTransactionPatterns(active?.rows||[]),[active]);
  const selectedAnalysisSheets=active?analysisSelections[active.id]||[]:[];

  useEffect(()=>{
    let activeRequest=true;
    const refreshSettings=()=>fetch("/api/settings",{cache:"no-store"}).then(async response=>({response,payload:await response.json()})).then(({response,payload})=>{if(activeRequest&&response.ok)setCompany(payload.company||{name:currentUser.workspaceName});}).catch(()=>undefined);
    Promise.all([fetch("/api/conversions",{cache:"no-store"}),fetch("/api/exports",{cache:"no-store"}),fetch("/api/settings",{cache:"no-store"})]).then(async responses=>Promise.all(responses.map(async response=>({response,payload:await response.json()})))).then(([conversionResult,exportResult,settingsResult])=>{
      if(!activeRequest)return;
      if(conversionResult.response.ok){const restored=(conversionResult.payload.conversions||[]).map((item:Job&{updatedAt?:string})=>({...item,updated:relativeTimestamp(item.updatedAt,item.updatedAt||"—"),selected:false,sourceBytes:undefined}));setJobs(restored);fingerprintsRef.current=new Set(restored.map((item:Job)=>item.fingerprint).filter(Boolean) as string[]);}
      else flash(conversionResult.payload.error||"Could not load saved conversions");
      if(exportResult.response.ok)setExports(exportResult.payload.exports||[]);
      if(settingsResult.response.ok)setCompany(settingsResult.payload.company||{name:currentUser.workspaceName});
    }).catch(()=>flash("Saved history is temporarily unavailable")).finally(()=>{if(activeRequest)setHistoryLoading(false)});
    const channel="BroadcastChannel" in window?new BroadcastChannel("ledgerlift-settings"):null;
    channel?.addEventListener("message",refreshSettings);
    const storage=(event:StorageEvent)=>{if(event.key==="ledgerlift:settings-updated")void refreshSettings();};
    window.addEventListener("storage",storage);
    return()=>{activeRequest=false;channel?.close();window.removeEventListener("storage",storage)};
  },[currentUser.workspaceName]);

  useEffect(()=>{
    const timer=window.setInterval(()=>setClock(Date.now()),30_000);
    return()=>window.clearInterval(timer);
  },[]);

  function flash(message:string){setToast(message);window.setTimeout(()=>setToast(""),2800);}
  function updateJob(id:string,fn:(j:Job)=>Job){setJobs(js=>js.map(j=>j.id===id?fn(j):j)); if(active?.id===id)setActive(a=>a?fn(a):a);}
  async function patchConversion(id:string,changes:Record<string,unknown>){const response=await fetch("/api/conversions",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({id,...changes})});if(!response.ok){const payload=await response.json().catch(()=>({}));throw new Error(payload.error||"Could not save conversion history");}}
  async function extractWithOcr(fileName:string,bytes:Uint8Array,password?:string,jobId?:string){
    let session:Awaited<ReturnType<typeof createOcrSession>>|null=null;
    try{
      return await extractBankStatement(fileName,bytes,password,{ocrPage:async(page,pageNumber)=>{
        session??=await createOcrSession(progress=>{
          if(jobId)updateJob(jobId,job=>({...job,ocrProgress:Math.round(progress.progress*100),ocrEngine:progress.engine,updated:`OCR page ${progress.page} · ${progress.status}`}));
        },{documentType:"bank-statement"});
        if(jobId)updateJob(jobId,job=>({...job,ocrEngine:session?.engine,updated:`OCR page ${pageNumber} · preparing`}));
        return session.processPage(page,pageNumber);
      }});
    }finally{await session?.close();}
  }
  function closePassword(){setPasswordJobId(null);setPdfPassword("");setPasswordError("");setUnlocking(false);}
  function openReview(job:Job){
    setPreviewPage(1);setReviewQuery("");setReviewDateFrom("");setReviewDateTo("");setReviewFlaggedOnly(false);setReviewView("summary");setBulkReviewConfirm(false);
    setSummaryDraft({name:job.name,bank:job.bank,period:job.period,exportedBy:job.exportedBy||currentUser.email,reviewedBy:job.reviewedBy||currentUser.email,summaryNote:job.summaryNote||company.exportFooter||""});setActive(job);
  }
  function openJob(job:Job){if(job.status==="Password required"){setPasswordJobId(job.id);setPasswordError("");}else openReview(job);}
  async function applyExtraction(id:string,result:Awaited<ReturnType<typeof extractBankStatement>>){
    const confidence=result.rows.length?result.rows.reduce((s,r)=>s+r.confidence,0)/result.rows.length:54;
    const status:Status=!result.rows.length?"Needs review":confidence<88?"Needs review":"Ready";
    const changes={pages:result.pages,rows:result.rows,confidence,status,bank:result.bank,warnings:result.warnings,scannedPages:result.scannedPages};
    updateJob(id,j=>({...j,...changes,updated:"Just now",sourceBytes:status==="Ready"?undefined:j.sourceBytes}));await patchConversion(id,changes);
    return result.rows.length;
  }
  async function ingest(files:FileList|File[]){
    const pdfs=Array.from(files).filter(f=>f.type==="application/pdf"||f.name.toLowerCase().endsWith(".pdf"));
    if(!pdfs.length){flash("Choose one or more PDF bank statements");return;}
    for(const file of pdfs){
      if(file.size>50*1024*1024){flash(`${file.name} exceeds the 50 MB upload limit`);continue;}
      const sourceBytes=new Uint8Array(await file.arrayBuffer()),fingerprint=await fileFingerprint(file,sourceBytes);
      if(fingerprintsRef.current.has(fingerprint)||jobs.some(job=>job.fingerprint===fingerprint)){flash(`${file.name} is already in this workspace`);continue;}
      fingerprintsRef.current.add(fingerprint);
      const id=`job-${Date.now()}-${fingerprint.slice(0,8)}`;
      const base:Job={id,name:file.name.replace(/\.pdf$/i,""),bank:"Bank pending detection",period:"Detected during extraction",pages:0,confidence:0,status:"Processing",updated:"Just now",rows:[],lifecycle:"active",fingerprint,sourceBytes,sourceFileName:file.name};
      setJobs(js=>[base,...js]);
      const createResponse=await fetch("/api/conversions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...base,sourceBytes:undefined})});
      if(!createResponse.ok){const payload=await createResponse.json().catch(()=>({}));setJobs(js=>js.filter(job=>job.id!==id));fingerprintsRef.current.delete(fingerprint);flash(payload.error||`Could not save ${file.name}`);continue;}
      try{
        const result=await extractWithOcr(file.name,sourceBytes.slice(),undefined,id);
        const rowCount=await applyExtraction(id,result);
        flash(rowCount?`${rowCount} transactions extracted from ${file.name}`:`No validated transactions found — routed to review`);
      }catch(error){
        const password=isPasswordFailure(error);
        if(!password)console.error(`PDF extraction failed for ${file.name}`,error);
        const failedStatus:Status=password?"Password required":"Failed",warnings=password?["Password-protected PDF","Enter the statement password to continue"]:["PDF processing failed before page reading","The PDF could not be opened"];
        const detail=error instanceof Error?error.message:String(error);
        const diagnostic=detail&&!/password/i.test(detail)?`Diagnostic: ${detail.replace(/\s+/g," ").slice(0,300)}`:"";
        if(diagnostic)warnings.push(diagnostic);
        updateJob(id,j=>({...j,status:failedStatus,confidence:0,updated:"Extraction stopped",sourceBytes:j.sourceBytes,warnings}));await patchConversion(id,{status:failedStatus,confidence:0,warnings});
        if(password){setPasswordJobId(id);setPasswordError("");}
        flash(password?"This PDF requires a password":"PDF processing failed — open the statement for details");
      }
    }
    if(inputRef.current)inputRef.current.value="";
  }
  async function unlockPdf(event:FormEvent){
    event.preventDefault();
    if(!passwordJob?.sourceBytes||!pdfPassword){setPasswordError(passwordJob?.sourceBytes?"Enter the PDF password":"Re-upload this statement to unlock it");return;}
    setUnlocking(true);setPasswordError("");
    updateJob(passwordJob.id,j=>({...j,status:"Processing",updated:"Unlocking…",warnings:["Opening password-protected PDF"]}));
    try{
      const result=await extractWithOcr(passwordJob.sourceFileName||`${passwordJob.name}.pdf`,passwordJob.sourceBytes.slice(),pdfPassword,passwordJob.id);
      const rowCount=await applyExtraction(passwordJob.id,result);
      closePassword();flash(rowCount?`PDF unlocked · ${rowCount} transactions extracted`:`PDF unlocked · routed to review`);
    }catch(error){
      if(isPasswordFailure(error)){
        const warnings=["Password-protected PDF","Incorrect password. Try again."];updateJob(passwordJob.id,j=>({...j,status:"Password required",updated:"Password rejected",warnings}));await patchConversion(passwordJob.id,{status:"Password required",warnings});
        setPasswordError("Incorrect password. Check the password and try again.");
      }else{
        console.error(`PDF extraction failed for ${passwordJob.sourceFileName||passwordJob.name}`,error);
        const detail=error instanceof Error?error.message:String(error),warnings=["PDF unlocked","PDF processing failed before page reading",`Diagnostic: ${detail.replace(/\s+/g," ").slice(0,300)}`];updateJob(passwordJob.id,j=>({...j,status:"Failed",updated:"Extraction stopped",sourceBytes:j.sourceBytes,warnings}));await patchConversion(passwordJob.id,{status:"Failed",warnings});
        closePassword();flash("The password worked, but the PDF could not be processed");
      }
    }finally{setPdfPassword("");setUnlocking(false);}
  }
  async function exportJobs(selection?:Job[],record=true){
    const chosen=selection?.length?selection:activeJobs.filter(j=>j.selected);
    const finalJobs=chosen.length?chosen:activeJobs.filter(job=>job.rows.length>0);const unresolved=finalJobs.filter(job=>job.status!=="Ready"||job.rows.some(row=>row.validation==="Review"));
    if(unresolved.length){openReview(unresolved[0]);flash(`${unresolved.length} statement(s) must be fully reviewed before export`);return;}
    const rows=finalJobs.flatMap(j=>j.rows);
    if(!rows.length){flash("No extracted rows are ready to export");return;}
    const identity={companyName:company.name,legalName:company.legalName,gstin:company.gstin,exportFooter:finalJobs.length===1?(finalJobs[0].summaryNote||company.exportFooter):company.exportFooter,exportedBy:finalJobs.length===1?(finalJobs[0].exportedBy||currentUser.email):currentUser.email,reviewedBy:[...new Set(finalJobs.map(job=>job.reviewedBy||currentUser.email))].join(", ")};
    const analysisSheets=[...new Set(finalJobs.flatMap(job=>analysisSelections[job.id]||[]))];
    const workbook=buildExcelWorkbook(finalJobs,identity,{analysisSheets}); const bytes=workbook.buffer.slice(workbook.byteOffset,workbook.byteOffset+workbook.byteLength) as ArrayBuffer;
    const blob=new Blob([bytes],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
    const fileName=finalJobs.length===1?`${finalJobs[0].name.replace(/[^a-z0-9 ._-]/gi,"_")}_converted.xlsx`:`LedgerLift_Export_${new Date().toISOString().slice(0,10)}.xlsx`;
    const url=URL.createObjectURL(blob); const a=document.createElement("a");a.href=url;a.download=fileName;a.click();URL.revokeObjectURL(url);
    if(record){
      const response=await fetch("/api/exports",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({fileName,conversionIds:finalJobs.map(job=>job.id),rowCount:rows.length,workbookBase64:bytesToBase64(workbook)})});
      if(response.ok){
        const payload=await response.json();setExports(current=>[payload.export,...current]);const now=new Date().toISOString();setJobs(current=>current.map(job=>finalJobs.some(item=>item.id===job.id)?{...job,exportedAt:now}:job));
        flash("Excel workbook generated and saved to export history");
      }else flash("Workbook downloaded, but export history could not be saved");
      return;
    }
    flash("Previous Excel export downloaded again");
  }
  async function saveEdit(){if(!active||!editing)return;const reviewedAt=new Date().toISOString(),rows=active.rows.map(row=>row.id===editing.id?{...editing,confidence:100,validation:"Valid" as const,issue:"",reviewedAt,reviewedBy:currentUser.email,reviewMethod:"edited" as const,reviewNote:editing.issue||"Reviewer edited and accepted this row"}:row),status=statusAfterReview(rows),reviewed=status==="Ready";updateJob(active.id,job=>({...job,rows,status,reviewedAt:reviewed?reviewedAt:job.reviewedAt,reviewedBy:currentUser.email}));await patchConversion(active.id,{rows,status,reviewed,reviewedBy:currentUser.email,reviewAction:"row_edit"});setEditing(null);flash(reviewed?"Correction saved · statement review complete":`${rows.filter(row=>row.validation==="Review").length} flagged row(s) still require review`);}
  async function acceptAllFlagged(){
    if(!active||bulkReviewSaving)return;
    const flagged=active.rows.filter(row=>row.validation==="Review");
    if(!flagged.length){setBulkReviewConfirm(false);flash("There are no flagged rows left to review");return;}
    const reviewedAt=new Date().toISOString();
    const {rows,acceptedCount}=acceptFlaggedRows(active.rows,currentUser.email,reviewedAt);
    setBulkReviewSaving(true);
    try{
      await patchConversion(active.id,{rows,status:"Ready",reviewed:true,reviewedBy:currentUser.email,reviewAction:"bulk_accept_flagged",bulkReviewedCount:acceptedCount});
      updateJob(active.id,job=>({...job,rows,status:"Ready",reviewedAt,reviewedBy:currentUser.email}));
      setReviewFlaggedOnly(false);setBulkReviewConfirm(false);
      flash(`${acceptedCount} flagged row${acceptedCount===1?"":"s"} reviewed and accepted`);
    }catch(error){
      flash(error instanceof Error?error.message:"Could not review the flagged rows");
    }finally{setBulkReviewSaving(false);}
  }
  async function saveSummary(){
    if(!active)return;const next={...summaryDraft,name:summaryDraft.name.trim(),bank:summaryDraft.bank.trim(),period:summaryDraft.period.trim(),exportedBy:summaryDraft.exportedBy.trim(),reviewedBy:summaryDraft.reviewedBy.trim(),summaryNote:summaryDraft.summaryNote.trim()};
    if(!next.name||!next.bank){flash("Statement name and bank are required");return;}setSummarySaving(true);
    try{updateJob(active.id,job=>({...job,...next}));await patchConversion(active.id,next);setSummaryDraft(next);flash("Summary details saved for the Excel workbook");}catch(error){flash(error instanceof Error?error.message:"Could not save summary details");}finally{setSummarySaving(false);}
  }
  async function completeReview(){if(!active)return;if(!active.rows.length){flash("A statement without transactions cannot be marked ready");return;}const remaining=active.rows.filter(row=>row.validation==="Review").length;if(remaining){setReviewView("transactions");setReviewFlaggedOnly(true);flash(`${remaining} flagged row(s) must be resolved first`);return;}const reviewedAt=new Date().toISOString(),reviewedBy=active.reviewedBy||summaryDraft.reviewedBy||currentUser.email;updateJob(active.id,job=>({...job,status:"Ready",reviewedAt,reviewedBy}));await patchConversion(active.id,{status:"Ready",reviewed:true,reviewedBy});flash("Statement marked reviewed and ready for export");}
  async function archiveSelected(){const ids=new Set(selectedJobs.map(j=>j.id));setJobs(js=>js.map(j=>ids.has(j.id)?{...j,lifecycle:"archived",selected:false}:j));if(active&&ids.has(active.id))setActive(null);await fetch("/api/conversions",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({ids:[...ids],lifecycle:"archived"})});flash(`${ids.size} conversion${ids.size===1?"":"s"} archived`);}
  async function restoreSelected(){const ids=new Set(selectedJobs.map(j=>j.id));setJobs(js=>js.map(j=>ids.has(j.id)?{...j,lifecycle:"active",selected:false}:j));await fetch("/api/conversions",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({ids:[...ids],lifecycle:"active"})});flash(`${ids.size} conversion${ids.size===1?"":"s"} restored`);}
  async function deleteSelected(){
    const ids=new Set(selectedJobs.map(j=>j.id));
    const response=await fetch("/api/conversions",{method:"DELETE",headers:{"content-type":"application/json"},body:JSON.stringify({ids:[...ids]})});if(!response.ok){flash("Could not delete the selected conversions");return;}
    for(const job of selectedJobs)if(job.fingerprint)fingerprintsRef.current.delete(job.fingerprint);
    setJobs(js=>js.filter(j=>!ids.has(j.id)));if(active&&ids.has(active.id))setActive(null);if(passwordJobId&&ids.has(passwordJobId))closePassword();
    setDeleteConfirm(false);flash(`${ids.size} conversion${ids.size===1?"":"s"} permanently deleted`);
  }
  function downloadExport(item:ExportEvent){const anchor=document.createElement("a");anchor.href=`/api/exports/${encodeURIComponent(item.id)}`;anchor.download=item.fileName;anchor.click();flash("Saved workbook download started");}
  function toggleAll(checked:boolean){const ids=new Set(filtered.map(j=>j.id));setJobs(js=>js.map(j=>ids.has(j.id)?{...j,selected:checked}:j));}
  function toggleAnalysisSheet(id:PatternSheetId){
    if(!active)return;
    setAnalysisSelections(current=>{
      const selected=current[active.id]||[];
      return {...current,[active.id]:selected.includes(id)?selected.filter(item=>item!==id):[...selected,id]};
    });
  }

  return <div className="app-shell workspace-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">LL</span><span>LedgerLift</span></div>
      <nav aria-label="Primary navigation">
        <button data-guide-nav="workspace" className={`nav-item ${section==="workspace"?"active":""}`} onClick={()=>{setSection("workspace");window.scrollTo({top:0,behavior:"smooth"});announceProductGuideTab("workspace")}}><Icon name="grid"/>Workspace</button>
        <button data-guide-nav="statements" className="nav-item" onClick={()=>{setSection("workspace");window.setTimeout(()=>document.getElementById("statements")?.scrollIntoView({behavior:"smooth"}),0);announceProductGuideTab("statements")}}><Icon name="file"/>Statements <span className="nav-count">{activeJobs.length}</span></button>
        <button data-guide-nav="exports" className={`nav-item ${section==="exports"?"active":""}`} onClick={()=>{setSection("exports");announceProductGuideTab("exports")}}><Icon name="export"/>Exports <span className="nav-count">{exports.length}</span></button>
        <Link data-guide-nav="pdf-extract" className="nav-item" href="/pdf-tools"><Icon name="file"/>PDF tools</Link>
        <button data-guide-nav="mapping-rules" className="nav-item" onClick={()=>{flash("Mapping templates arrive in Phase 2");announceProductGuideTab("mapping-rules")}}><Icon name="shield"/>Mapping rules</button>
        {currentUser.role==="admin"?<button data-guide-nav="admin" className="nav-item" onClick={()=>{window.location.href="/admin"}}><Icon name="users"/>Admin</button>:null}
        {currentUser.developerMode?<Link data-guide-nav="developer" className="nav-item developer-nav" href="/developer"><Icon name="alert"/>Developer tickets</Link>:null}
        <Link data-guide-nav="settings" className="nav-item" href="/settings"><Icon name="settings"/>Settings</Link>
        <Link data-guide-nav="product-guide" className="nav-item" href="/help"><Icon name="file"/>Product guide</Link>
      </nav>
      <div className="sidebar-note"><Icon name="shield"/><div><strong>Review before export</strong><span>Low-confidence rows never pass silently.</span></div></div>
      <button className="firm-switch"><span className="avatar">{currentUser.workspaceName.split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase()}</span><span><strong>{currentUser.workspaceName}</strong><small>{currentUser.role} workspace</small></span><b>⌄</b></button>
    </aside>

    <main className="main">
      <header className="topbar"><div className="topbar-left"><div className="crumb">Workspace / <strong>{section==="exports"?"Export history":"Bank statements"}</strong></div>{currentUser.role==="admin"?<nav className="dashboard-switch" aria-label="Switch dashboard"><Link className="active" href="/">Excel converter</Link><Link href="/admin">Admin users</Link><Link href="/admin/operations">Operations</Link></nav>:null}</div><div className="top-actions"><Link className="help" href="/help">Product guide</Link><Link className="help" href="/settings"><Icon name="settings"/>Settings</Link>{currentUser.developerMode?<Link className="help developer-mode-link" href="/developer">Developer mode</Link>:null}<NotificationsMenu/><span className="user-email">{currentUser.email}</span><span className="avatar light">{currentUser.name.split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase()}</span></div></header>
      <section className={`content ${section!=="workspace"?"hidden-section":""}`}>
        <div data-guide-target="workspace-heading" className="page-heading"><div><p className="eyebrow">EXTRACTION WORKSPACE</p><h1>Bank statement workspace</h1><p>Convert statement PDFs into review-ready Excel workbooks.</p></div><button data-guide-target="upload-statements" className="primary" onClick={()=>inputRef.current?.click()}><Icon name="upload"/>Upload statements</button></div>

        <div className="overview-grid">
          <div className={`upload-card ${drag?"dragging":""}`} onDragOver={(e:DragEvent)=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={(e:DragEvent)=>{e.preventDefault();setDrag(false);ingest(e.dataTransfer.files)}} onClick={()=>inputRef.current?.click()} role="button" tabIndex={0} onKeyDown={e=>{if(e.key==="Enter"||e.key===" ")inputRef.current?.click()}}>
            <input ref={inputRef} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e:ChangeEvent<HTMLInputElement>)=>e.target.files&&ingest(e.target.files)}/>
            <div className="upload-icon"><Icon name="upload" size={28}/></div><strong>Drop bank statement PDFs here</strong><span>Digital or scanned PDF · Up to 50 MB each</span><button className="text-button">Browse files</button>
          </div>
          <div data-guide-target="queue" className="queue-card card"><div className="card-title"><span>Processing queue</span><small>Live</small></div>
            <div className="queue-row"><span className="q-number forest">{processing}</span><span>Processing</span><i role="progressbar" aria-label="Statements processing" aria-valuemin={0} aria-valuemax={queueTotal} aria-valuenow={processing}><b style={{width:`${queuePercent(processing)}%`}}/></i></div>
            <div className="queue-row"><span className="q-number amber">{review}</span><span>Needs review</span><i role="progressbar" aria-label="Statements needing review" aria-valuemin={0} aria-valuemax={queueTotal} aria-valuenow={review}><b className="amber-bar" style={{width:`${queuePercent(review)}%`}}/></i></div>
            <div className="queue-row"><span className="q-number green">{ready}</span><span>Ready</span><i role="progressbar" aria-label="Statements ready" aria-valuemin={0} aria-valuemax={queueTotal} aria-valuenow={ready}><b className="green-bar" style={{width:`${queuePercent(ready)}%`}}/></i></div>
          </div>
          <div className="metrics-stack"><div className="metric-card card"><span>Avg. confidence</span><strong>{avg.toFixed(1)}%</strong><small>Across completed jobs</small></div><div className="metric-card card"><span>Rows extracted</span><strong>{activeJobs.reduce((s,j)=>s+j.rows.length,0).toLocaleString("en-IN")}</strong><small>Normalized transactions</small></div></div>
        </div>

        <section data-guide-target="statement-directory" className="table-card card" id="statements">
          <div data-guide-target="statement-tabs" className="conversion-tabs" aria-label="Conversion lifecycle"><button className={view==="active"?"active":""} onClick={()=>setView("active")}>Current <span>{activeJobs.length}</span></button><button className={view==="archived"?"active":""} onClick={()=>setView("archived")}>Archived <span>{jobs.length-activeJobs.length}</span></button></div>
          <div className="table-tools"><div className="search"><Icon name="search"/><input aria-label="Search statements" placeholder="Search statements" value={query} onChange={e=>setQuery(e.target.value)}/></div><select aria-label="Filter by status" value={filter} onChange={e=>setFilter(e.target.value)}><option>All statuses</option><option>Ready</option><option>Exported</option><option>Needs review</option><option>Processing</option><option>Password required</option><option>Failed</option></select><div className="spacer"/>{selectedJobs.length?<span className="selection-count">{selectedJobs.length} selected</span>:null}{view==="active"?<button className="secondary compact" disabled={!selectedJobs.length} onClick={archiveSelected}><Icon name="archive"/>Archive</button>:<button className="secondary compact" disabled={!selectedJobs.length} onClick={restoreSelected}><Icon name="restore"/>Restore</button>}<button className="secondary compact danger-text" disabled={!selectedJobs.length} onClick={()=>setDeleteConfirm(true)}><Icon name="trash"/>Delete</button>{view==="active"?<button className="secondary" disabled={!selectedJobs.length} onClick={()=>exportJobs(selectedJobs)}><Icon name="export"/>Export selected</button>:null}</div>
          <div className="table-scroll"><table><thead><tr><th><input type="checkbox" aria-label="Select all visible conversions" checked={!!filtered.length&&filtered.every(j=>j.selected)} onChange={e=>toggleAll(e.target.checked)}/></th><th>Statement ↕</th><th>Bank</th><th>Period</th><th>Pages</th><th>Confidence</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>{filtered.map(j=><tr key={j.id}>
            <td><input type="checkbox" aria-label={`Select ${j.name}`} checked={!!j.selected} onChange={e=>setJobs(js=>js.map(x=>x.id===j.id?{...x,selected:e.target.checked}:x))}/></td>
            <td><button className="statement-link" onClick={()=>openJob(j)}>{j.name}</button></td><td>{j.bank}</td><td>{j.period}</td><td>{j.pages||"—"}</td>
            <td>{j.status==="Processing"?<span className="processing-text">Extracting…</span>:<div className="confidence"><span>{j.confidence.toFixed(1)}%</span><i><b className={j.confidence<88?"low":""} style={{width:`${j.confidence}%`}}/></i></div>}</td>
            <td><span className={`status ${jobStatus(j).toLowerCase().replace(/ /g,"-")}`}>{jobStatus(j)}</span></td><td>{j.updatedAt?relativeTimestamp(j.updatedAt,j.updated,clock):j.updated}</td><td><button className="kebab" aria-label={`Actions for ${j.name}`} onClick={()=>openJob(j)}>•••</button></td>
          </tr>)}</tbody></table></div>
          {!filtered.length?<div className="conversion-empty"><Icon name={view==="archived"?"archive":"file"} size={28}/><strong>{historyLoading?"Loading saved conversions":view==="archived"?"No archived conversions":"No matching conversions"}</strong><span>{historyLoading?"Restoring your workspace history…":view==="archived"?"Archived statements will remain available here until permanently deleted.":"Upload a statement or change the search and status filters."}</span></div>:null}
          <div className="table-footer"><span>{filtered.length} of {visibleJobs.length} {view==="archived"?"archived ":""}statements</span><span className="schema-note">Standardized schema · Audit-ready export</span><div><button disabled>‹</button><button className="page">1</button><button disabled>›</button></div></div>
        </section>
      </section>
      <section className={`content export-content ${section!=="exports"?"hidden-section":""}`}><div data-guide-target="exports-heading" className="page-heading"><div><p className="eyebrow">DURABLE OUTPUT MEMORY</p><h1>Export history</h1><p>Audit bank-statement workbooks and PDF Tools exports from one workspace history.</p></div><button className="primary" onClick={()=>exportJobs()}><Icon name="export"/>New bank export</button></div><div className="export-metrics"><article className="card"><span>Recorded exports</span><strong>{exports.length}</strong><small>Bank statements and PDF Tools</small></article><article className="card"><span>Rows delivered</span><strong>{exports.reduce((sum,item)=>sum+item.rowCount,0).toLocaleString("en-IN")}</strong><small>Across completed and failed attempts</small></article><article className="card"><span>PDF Tools exports</span><strong>{exports.filter(item=>item.kind==="pdf-tool").length}</strong><small>Auditable general-document output</small></article></div><section data-guide-target="exports-history" className="card export-history-card"><div className="table-tools"><div className="search"><Icon name="search"/><input aria-label="Search export history" placeholder="Search file or exporter" value={exportQuery} onChange={event=>setExportQuery(event.target.value)}/></div><div className="spacer"/><span className="directory-count">{filteredExports.length} exports</span></div><div className="table-scroll"><table className="export-table"><thead><tr><th>File</th><th>Source</th><th>Format</th><th>Rows</th><th>Exported by</th><th>Created</th><th>Action</th></tr></thead><tbody>{filteredExports.map(item=><tr key={item.id}><td><strong>{item.fileName}</strong>{item.status==="failed"?<span className="status failed">Failed</span>:null}</td><td>{item.kind==="pdf-tool"?"PDF Tools":`${item.conversionIds.length} statement${item.conversionIds.length===1?"":"s"}`}</td><td>{(item.format||"xlsx").toUpperCase()}</td><td>{item.rowCount.toLocaleString("en-IN")}</td><td>{item.actorEmail}</td><td>{relativeTimestamp(item.createdAt,item.createdAt||"—",clock)}</td><td>{item.kind==="pdf-tool"?<span className="audit-only">Audit record</span>:<button className="secondary compact" onClick={()=>downloadExport(item)}>Download again</button>}</td></tr>)}</tbody></table></div>{!filteredExports.length?<div className="conversion-empty"><Icon name="export" size={28}/><strong>No saved exports yet</strong><span>Every generated workbook or PDF Tools export will appear here with its actor and timestamp.</span></div>:null}</section></section>
    </main>

    {active&&<div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setActive(null)}}><section className="review-panel" role="dialog" aria-modal="true" aria-label="Review extracted statement">
      <div className="review-head"><div><p className="eyebrow">STATEMENT REVIEW</p><h2>{active.name}</h2><span>{active.bank} · {active.pages} pages · {active.rows.length} transactions{active.reviewedAt?` · Reviewed ${relativeTimestamp(active.reviewedAt,active.reviewedAt,clock)}`:""}</span></div><div>{isComplaintEligible(active.status,active.rows.length)?<button className="secondary support-report-button" onClick={()=>setComplaintOpen(true)}><Icon name="alert"/>Raise complaint</button>:null}<button className="secondary" disabled={!active.rows.length||active.rows.some(row=>row.validation==="Review")} onClick={completeReview}><Icon name="check"/>Complete review</button><button className="secondary" disabled={active.status!=="Ready"||active.rows.some(row=>row.validation==="Review")} onClick={()=>exportJobs([active])}><Icon name="export"/>Export Excel</button><button className="icon-button" aria-label="Close review" onClick={()=>setActive(null)}><Icon name="close"/></button></div></div>
      <div className="review-summary"><span><b>{active.rows.filter(r=>r.validation==="Review").length}</b> rows need attention</span><span><b>{active.confidence.toFixed(1)}%</b> extraction confidence</span><span><b>₹{money(active.rows.reduce((s,r)=>s+r.credit-r.debit,0))}</b> net movement</span></div>
      <div className="review-step-tabs" role="tablist" aria-label="Statement review pages"><button role="tab" aria-selected={reviewView==="summary"} className={reviewView==="summary"?"active":""} onClick={()=>setReviewView("summary")}><b>1</b><span>Summary<small>Workbook cover sheet</small></span></button><button role="tab" aria-selected={reviewView==="transactions"} className={reviewView==="transactions"?"active":""} onClick={()=>setReviewView("transactions")}><b>2</b><span>Transactions<small>Review extracted entries</small></span></button></div>
      {active.warnings?.length?<div className="warning-strip"><Icon name="alert"/><span>{active.warnings.slice(0,3).join(" · ")}{active.warnings.length>3?` · +${active.warnings.length-3} more`:""}</span></div>:null}
      {reviewView==="summary"?<div className="summary-review-body"><form className="workbook-summary-preview" onSubmit={event=>{event.preventDefault();void saveSummary()}}><div className="summary-sheet-title"><p>PDF TO EXCEL</p><h3>Bank statement summary</h3><span>These values appear on the first worksheet of the exported Excel file.</span></div><section><h4>Account details</h4><div className="summary-edit-grid"><label>Statement name<input required maxLength={180} value={summaryDraft.name} onChange={event=>setSummaryDraft({...summaryDraft,name:event.target.value})}/></label><label>Bank<input required maxLength={120} value={summaryDraft.bank} onChange={event=>setSummaryDraft({...summaryDraft,bank:event.target.value})}/></label><label className="wide">Statement period<input maxLength={120} value={summaryDraft.period} onChange={event=>setSummaryDraft({...summaryDraft,period:event.target.value})}/></label></div></section><section><h4>Financial summary</h4><div className="summary-metrics-grid"><span><small>Opening balance</small><b>₹{money(activeSummary.opening)}</b></span><span><small>Total credits</small><b className="positive">₹{money(activeSummary.credits)}</b></span><span><small>Total debits</small><b className="negative">₹{money(activeSummary.debits)}</b></span><span><small>Extracted closing</small><b>₹{money(activeSummary.closing)}</b></span><span><small>Calculated closing</small><b>₹{money(activeSummary.calculatedClosing)}</b></span><span><small>Balance difference</small><b className={Math.abs(activeSummary.difference)<=.01?"positive":"negative"}>₹{money(activeSummary.difference)}</b></span></div></section><section><h4>Optional pattern sheets</h4><div className="pattern-sheet-options">{activePatterns.map(pattern=><label className="pattern-sheet-option" key={pattern.id}><input type="checkbox" checked={selectedAnalysisSheets.includes(pattern.id)} onChange={()=>toggleAnalysisSheet(pattern.id)}/><span><strong>{pattern.name}</strong><small>{pattern.description}</small>{pattern.caution?<em>{pattern.caution}</em>:null}</span><b>{pattern.matches.length}</b></label>)}</div><p className="pattern-sheet-summary">{selectedAnalysisSheets.length?`${selectedAnalysisSheets.length} optional sheet${selectedAnalysisSheets.length===1?"":"s"} will be added with Excel filters and links back to Transactions.`:"No optional pattern sheets selected."}</p><p className="pattern-sheet-note">Cash classification is split by evidence: narration-confirmed cash is identified directly, while rows with no cheque/reference are labelled as candidates because UPI, NEFT, IMPS, card, and bank-charge rows may also lack cheque numbers.</p></section><section><h4>Workbook credits</h4><div className="summary-edit-grid"><label>Exported by<input maxLength={160} value={summaryDraft.exportedBy} onChange={event=>setSummaryDraft({...summaryDraft,exportedBy:event.target.value})}/></label><label>Reviewed by<input maxLength={160} value={summaryDraft.reviewedBy} onChange={event=>setSummaryDraft({...summaryDraft,reviewedBy:event.target.value})}/></label><label className="wide">Workbook note<textarea maxLength={300} value={summaryDraft.summaryNote} onChange={event=>setSummaryDraft({...summaryDraft,summaryNote:event.target.value})}/></label></div></section><div className="summary-form-actions"><button type="submit" className="secondary" disabled={summarySaving}>{summarySaving?"Saving…":"Save summary details"}</button><button type="button" className="primary" onClick={()=>setReviewView("transactions")}>Continue to transactions</button></div></form></div>:
      active.rows.length?<div className="review-body"><aside className="source-preview"><div className="preview-toolbar"><span>Source text preview</span><div className="page-filter"><button aria-label="Previous source page" disabled={previewPage<=1} onClick={()=>setPreviewPage(page=>Math.max(1,page-1))}>‹</button><label><span className="sr-only">Source page</span><select aria-label="Source page" value={previewPage} onChange={event=>setPreviewPage(Number(event.target.value))}>{Array.from({length:Math.max(1,active.pages)},(_,index)=><option value={index+1} key={index+1}>Page {index+1} of {Math.max(1,active.pages)}</option>)}</select></label><button aria-label="Next source page" disabled={previewPage>=Math.max(1,active.pages)} onClick={()=>setPreviewPage(page=>Math.min(Math.max(1,active.pages),page+1))}>›</button></div></div><div className="paper"><div className="paper-bank">BANK STATEMENT</div><div className="paper-rule"/><p>Account statement transaction detail · Page {previewPage}</p>{previewRows.length?previewRows.map(r=><div className={`source-line ${editing?.id===r.id?"active":""}`} key={r.id} onClick={()=>setEditing({...r})}><span>{r.source||r.narration}</span></div>):<div className="source-page-empty">No extracted transaction rows on this page.</div>}<div className="paper-rule"/><small>Source text is aligned to extracted rows. Secure original-PDF storage is a separate milestone.</small></div></aside>
        <div className="row-review"><div className="review-table-head"><div className="review-title-line"><div><strong>Extracted transactions</strong><span>Flagged rows include short remarks and their source page.</span></div><b>{reviewRows.length} of {active.rows.length}</b></div><div className="review-legend" aria-label="Review color legend"><span><i className="valid"/><b>Green</b> Validated · 85–100%</span><span><i className="flagged"/><b>Amber</b> Review required · below 85% or validation issue</span></div><div className="review-filters"><div className="review-search"><Icon name="search" size={16}/><input aria-label="Search extracted transactions" placeholder="Search narration, reference, amount or page" value={reviewQuery} onChange={event=>setReviewQuery(event.target.value)}/></div><label>From<input type="date" aria-label="Transactions from date" value={reviewDateFrom} max={reviewDateTo||undefined} onChange={event=>setReviewDateFrom(event.target.value)}/></label><label>To<input type="date" aria-label="Transactions to date" value={reviewDateTo} min={reviewDateFrom||undefined} onChange={event=>setReviewDateTo(event.target.value)}/></label><button className={`flagged-only-filter ${reviewFlaggedOnly?"active":""}`} aria-pressed={reviewFlaggedOnly} onClick={()=>setReviewFlaggedOnly(value=>!value)}><i/>{reviewFlaggedOnly?"Showing flagged":"Flagged only"}<b>{active.rows.filter(row=>row.validation==="Review").length}</b></button>{active.rows.some(row=>row.validation==="Review")?<button className="bulk-review-button" onClick={()=>setBulkReviewConfirm(true)}><Icon name="check" size={15}/>Review all <b>{active.rows.filter(row=>row.validation==="Review").length}</b></button>:null}{reviewQuery||reviewDateFrom||reviewDateTo||reviewFlaggedOnly?<button className="clear-review-filters" onClick={()=>{setReviewQuery("");setReviewDateFrom("");setReviewDateTo("");setReviewFlaggedOnly(false)}}>Clear</button>:null}</div></div>{reviewRows.length?reviewRows.map(r=><button className={`review-row ${r.validation==="Review"?"flagged":""}`} key={r.id} onClick={()=>{setPreviewPage(r.page);setEditing({...r})}}><span className="date-cell">{r.date}<small>Page {r.page}</small></span><span className="narr-cell"><strong>{r.narration}</strong>{r.validation==="Review"?<span className="row-remarks"><small>Review remarks</small><ul>{reviewRemarks(r).map(reason=><li key={reason}>{reason}</li>)}</ul><em>Source location: page {r.page}</em></span>:<small>{r.reviewMethod==="bulk-accepted"?"Bulk reviewed · values unchanged":r.ref||"Validated row"}</small>}</span><span className="amount-cell">{r.credit?`+₹${money(r.credit)}`:`−₹${money(r.debit)}`}<small>Bal. ₹{money(r.balance)}</small></span><span className={`conf-chip ${r.confidence<85?"low":""}`}>{r.confidence}%</span><Icon name="edit"/></button>):<div className="review-filter-empty"><Icon name={reviewFlaggedOnly?"check":"search"} size={25}/><strong>{reviewFlaggedOnly?"No flagged transactions in this view":"No matching transactions"}</strong><span>{reviewFlaggedOnly?"All rows matching the current search and date range are validated.":"Change the search term or date range to see more rows."}</span><button onClick={()=>{setReviewQuery("");setReviewDateFrom("");setReviewDateTo("");setReviewFlaggedOnly(false)}}>Clear filters</button></div>}</div>
      </div>:<div className="empty-review"><Icon name="alert" size={32}/><h3>{emptyReviewCopy(active).title}</h3><p>{emptyReviewCopy(active).body}</p></div>}
    </section></div>}

    {passwordJob&&<div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!unlocking)closePassword()}}><section className="security-modal" role="dialog" aria-modal="true" aria-labelledby="password-title"><div className="security-icon"><Icon name="lock" size={25}/></div><p className="eyebrow">PROTECTED STATEMENT</p><h2 id="password-title">Enter PDF password</h2><p className="security-copy">Unlock <strong>{passwordJob.name}</strong> to continue extraction. The password is used only in this browser session and is never stored, logged, or added to Excel.</p>{passwordJob.sourceBytes?<form onSubmit={unlockPdf}><label>PDF password<input autoFocus autoComplete="off" type="password" value={pdfPassword} onChange={event=>{setPdfPassword(event.target.value);setPasswordError("")}} placeholder="Enter statement password" aria-invalid={!!passwordError}/></label>{passwordError?<p className="inline-error" role="alert">{passwordError}</p>:null}<div className="security-note"><Icon name="shield"/><span>Processed locally for this retry. Closing this dialog clears the password.</span></div><div className="security-actions"><button type="button" className="ghost" disabled={unlocking} onClick={closePassword}>Cancel</button><button type="submit" className="primary" disabled={unlocking||!pdfPassword}>{unlocking?"Unlocking…":"Unlock & extract"}</button></div></form>:<><div className="password-reupload"><Icon name="alert"/><span>This conversion predates secure retry. Re-upload the original PDF to enter its password.</span></div><div className="security-actions"><button className="ghost" onClick={closePassword}>Cancel</button><button className="primary" onClick={()=>{closePassword();inputRef.current?.click()}}>Re-upload PDF</button></div></>}</section></div>}

    {deleteConfirm&&<div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setDeleteConfirm(false)}}><section className="delete-modal" role="alertdialog" aria-modal="true" aria-labelledby="delete-title" aria-describedby="delete-description"><div className="danger-icon"><Icon name="trash" size={24}/></div><p className="eyebrow">PERMANENT DELETE</p><h2 id="delete-title">Delete {selectedJobs.length} conversion{selectedJobs.length===1?"":"s"}?</h2><p id="delete-description">This removes the selected conversion records and extracted values from this workspace. This action cannot be undone.</p><div className="delete-list">{selectedJobs.slice(0,3).map(job=><span key={job.id}>{job.name}</span>)}{selectedJobs.length>3?<small>+{selectedJobs.length-3} more</small>:null}</div><div className="security-actions"><button className="ghost" onClick={()=>setDeleteConfirm(false)}>Cancel</button><button className="danger-button" onClick={deleteSelected}><Icon name="trash"/>Delete permanently</button></div></section></div>}

    {editing&&<div className="editor-pop"><div className="editor-title"><strong>Correct extracted row</strong><button onClick={()=>setEditing(null)} aria-label="Close editor"><Icon name="close"/></button></div>{editing.validation==="Review"?<div className="editor-reason"><Icon name="alert"/><span>{editing.issue||"Low-confidence extraction requires reviewer confirmation"}</span></div>:null}<label>Transaction date<input value={editing.date} onChange={e=>setEditing({...editing,date:e.target.value})}/></label><label>Narration<textarea value={editing.narration} onChange={e=>setEditing({...editing,narration:e.target.value})}/></label><div className="field-grid"><label>Debit<input type="number" value={editing.debit} onChange={e=>setEditing({...editing,debit:Number(e.target.value)})}/></label><label>Credit<input type="number" value={editing.credit} onChange={e=>setEditing({...editing,credit:Number(e.target.value)})}/></label></div><label>Closing balance<input type="number" value={editing.balance} onChange={e=>setEditing({...editing,balance:Number(e.target.value)})}/></label><div className="editor-actions"><button className="ghost" onClick={()=>setEditing(null)}>Cancel</button><button className="primary" onClick={saveEdit}><Icon name="check"/>Save &amp; accept row</button></div></div>}
    {bulkReviewConfirm&&active?<div className="modal-backdrop bulk-review-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!bulkReviewSaving)setBulkReviewConfirm(false)}}><section className="bulk-review-modal" role="alertdialog" aria-modal="true" aria-labelledby="bulk-review-title" aria-describedby="bulk-review-description"><div className="bulk-review-icon"><Icon name="check" size={25}/></div><p className="eyebrow">BULK REVIEW</p><h2 id="bulk-review-title">Accept all {active.rows.filter(row=>row.validation==="Review").length} flagged rows?</h2><p id="bulk-review-description">This confirms the current extracted values without editing them. Original confidence scores and review reasons remain recorded in each row&apos;s audit data, and the statement becomes ready for export.</p><div className="bulk-review-warning"><Icon name="alert"/><span>Use this only after comparing the flagged rows with the source statement.</span></div><div className="security-actions"><button className="ghost" disabled={bulkReviewSaving} onClick={()=>setBulkReviewConfirm(false)}>Cancel</button><button className="primary" disabled={bulkReviewSaving} onClick={acceptAllFlagged}>{bulkReviewSaving?"Reviewing rows…":`Accept & review all ${active.rows.filter(row=>row.validation==="Review").length}`}</button></div></section></div>:null}
    {active?<SupportComplaint open={complaintOpen} sourceKind="bank_conversion" sourceId={active.id} sourceFileName={active.sourceFileName||`${active.name}.pdf`} sourceBytes={active.sourceBytes} failureStage="bank-statement extraction" defaultSubject={`Bank statement conversion failed: ${active.name}`} onClose={()=>setComplaintOpen(false)} onCreated={reference=>flash(`Complaint ${reference} submitted to the developer`)}/>:null}
    {toast&&<div className="toast"><Icon name="check"/>{toast}</div>}
  </div>;
}
