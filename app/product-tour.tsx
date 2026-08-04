"use client";

import { CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { ProductGuideTab } from "./product-guide-model";

type GuideState={
  status:"not_started"|"active"|"completed"|"skipped";
  runMode:"auto"|"manual";
  visitedTabs:ProductGuideTab[];
  eligibleTabs:ProductGuideTab[];
  shouldAutoStart:boolean;
};
type GuideStep={title:string;body:string;target:string;tip?:string};

const TAB_LABELS:Record<ProductGuideTab,string>={
  workspace:"Workspace",
  statements:"Statements",
  exports:"Exports",
  "pdf-extract":"PDF Tools · Extract",
  "pdf-convert":"PDF Tools · Convert",
  "pdf-organize":"PDF Tools · Organize",
  "pdf-security":"PDF Tools · Security",
  "mapping-rules":"Mapping rules",
  settings:"Settings",
  "product-guide":"Product guide",
  admin:"Admin users",
  operations:"Operations",
  developer:"Developer tickets",
};

const STEPS:Record<ProductGuideTab,GuideStep[]>={
  workspace:[
    {title:"Your conversion workspace",body:"This dashboard shows processing, review, and export readiness across your CA-firm workspace.",target:'[data-guide-target="workspace-heading"]'},
    {title:"Upload bank statements",body:"Add one or several PDF statements here. LedgerLift detects native text, protected files, and scanned pages that need OCR.",target:'[data-guide-target="upload-statements"]',tip:"Original PDFs stay isolated to your workspace."},
    {title:"Watch the review queue",body:"Use these counts to see what is processing, what needs verification, and what is ready for Excel.",target:'[data-guide-target="queue"]'},
  ],
  statements:[
    {title:"Choose active or archived work",body:"Active statements stay in the current queue. Archived statements remain recoverable until your firm’s retention policy removes them.",target:'[data-guide-target="statement-tabs"]'},
    {title:"Open a conversion",body:"Search, filter, select, review, export, archive, or permanently delete conversions from this directory.",target:'[data-guide-target="statement-directory"]',tip:"Low-confidence rows remain blocked until reviewed."},
  ],
  exports:[
    {title:"Export history",body:"Every bank-statement workbook and PDF Tools export is recorded here with its format, row count, actor, and timestamp.",target:'[data-guide-target="exports-heading"]'},
    {title:"Audit or download again",body:"Search the history, confirm who exported a file, and download retained bank-statement workbooks again.",target:'[data-guide-target="exports-history"]'},
  ],
  "pdf-extract":[
    {title:"Choose a PDF workflow",body:"PDF Tools separates extraction, conversion, page organization, and document security so each action stays predictable.",target:'[data-guide-target="pdf-mode-tabs"]'},
    {title:"Extract tables and text",body:"Upload native or scanned PDFs. OCR runs only when a page lacks usable text, then the same structure detector classifies the document.",target:'[data-guide-target="pdf-dropzone"]',tip:"Uncertain fields remain review-gated."},
  ],
  "pdf-convert":[
    {title:"Convert to the recommended format",body:"Structured financial documents route to Excel or CSV; letters and agreements route to Word or text. You can override ambiguous recommendations.",target:'[data-guide-target="pdf-utilities"]'},
    {title:"Review before exporting",body:"Check detected tables, descriptions, totals, and OCR warnings. Flagged documents require a named review-complete action.",target:'[data-guide-target="pdf-library"]'},
  ],
  "pdf-organize":[
    {title:"Organize PDF pages",body:"Use page tools to merge, split, rotate, reorder, extract, or remove pages without entering the financial parser.",target:'[data-guide-target="pdf-utilities"]'},
    {title:"Work on the selected document",body:"Select a saved or session document first; the available action and its privacy behavior appear in the detail panel.",target:'[data-guide-target="pdf-library"]'},
  ],
  "pdf-security":[
    {title:"Protect and sanitize PDFs",body:"Security tools cover password protection, unlocking, redaction, flattening, metadata removal, and validation.",target:'[data-guide-target="pdf-utilities"]'},
    {title:"Keep sensitive work deliberate",body:"LedgerLift labels sensitive detections, avoids silent exports, and records completed actions in workspace history.",target:'[data-guide-target="pdf-library"]'},
  ],
  "mapping-rules":[
    {title:"Start from the final template",body:"Upload the empty workbook that defines the required worksheet names, column order, and formatting.",target:'[data-guide-target="mapping-template"]',tip:"The template is the source of truth for the organized output."},
    {title:"Bulk process raw workbooks",body:"Add branch files together, review their deterministic order, and map equivalent column structures once.",target:'[data-guide-target="mapping-workspace"]'},
    {title:"Review formulas and exceptions",body:"Confirm flagged headers and choose the visible formula controls. Invalid declared-B2B GSTIN rows remain in B2B with a separate review record.",target:'[data-guide-target="mapping-workspace"]',tip:"Duplicate rate groups stay separate; their combined total is non-posting on Duplicate Summary."},
  ],
  settings:[
    {title:"Personal profile",body:"Update your name, designation, and phone. Your authenticated email and workspace role remain controlled by account access.",target:'[data-guide-target="profile-settings"]'},
    {title:"Firm and export identity",body:"Administrators manage the firm name, GSTIN, export footer, and retention policy used by future workbooks.",target:'[data-guide-target="company-settings"]'},
  ],
  "product-guide":[
    {title:"Detailed operating guide",body:"Return here for the complete upload, OCR, review, export, security, troubleshooting, and retention workflow.",target:'[data-guide-target="guide-heading"]'},
    {title:"Replay whenever needed",body:"Replay starts a fresh guided run across the tabs. It does not erase the account’s original completion or skip history.",target:'[data-guide-target="guide-replay"]'},
  ],
  admin:[
    {title:"User directory",body:"Invite team members, assign roles, and control account status without weakening workspace isolation.",target:'[data-guide-target="admin-heading"]'},
    {title:"Account lifecycle",body:"Track invitations and active users, then suspend or update access from the directory.",target:'[data-guide-target="admin-directory"]'},
  ],
  operations:[
    {title:"Operational readiness",body:"Monitor workspace health, extraction exceptions, exports, backups, retention, and audit evidence.",target:'[data-guide-target="operations-heading"]'},
    {title:"Audit and recovery",body:"Use the operation cards and audit log to investigate failures and create recovery evidence before risky maintenance.",target:'[data-guide-target="operations-content"]'},
  ],
  developer:[
    {title:"Conversion complaints",body:"Developer accounts receive reproducible bank and PDF Tools complaints with diagnostics and temporary source access.",target:'[data-guide-target="developer-heading"]'},
    {title:"Investigate and resolve",body:"Open a ticket, inspect diagnostics, add internal notes, resolve it, and notify the reporting user.",target:'[data-guide-target="developer-directory"]'},
  ],
};

function tabForPath(pathname:string):ProductGuideTab{
  if(pathname.startsWith("/pdf-tools"))return "pdf-extract";
  if(pathname.startsWith("/mapping-rules"))return "mapping-rules";
  if(pathname.startsWith("/settings"))return "settings";
  if(pathname.startsWith("/help"))return "product-guide";
  if(pathname.startsWith("/admin/operations"))return "operations";
  if(pathname.startsWith("/admin"))return "admin";
  if(pathname.startsWith("/developer"))return "developer";
  return "workspace";
}

async function guideRequest(action?:string,tab?:ProductGuideTab){
  const response=await fetch("/api/product-guide",action?{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action,tab}),
  }:{cache:"no-store"});
  if(!response.ok)throw new Error("Product guide unavailable");
  return (await response.json()).guide as GuideState;
}

export default function ProductTour(){
  const pathname=usePathname();
  const [guide,setGuide]=useState<GuideState|null>(null);
  const [activeTab,setActiveTab]=useState<ProductGuideTab|null>(null);
  const [stepIndex,setStepIndex]=useState(0);
  const [targetRect,setTargetRect]=useState<DOMRect|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const guideRef=useRef<GuideState|null>(null);
  useEffect(()=>{guideRef.current=guide;},[guide]);

  const showTab=useCallback((tab:ProductGuideTab,state=guideRef.current)=>{
    if(!state||state.status!=="active"||!state.eligibleTabs.includes(tab)||state.visitedTabs.includes(tab))return;
    setTargetRect(null);setStepIndex(0);setActiveTab(tab);
  },[]);

  useEffect(()=>{
    let current=true;
    void guideRequest().then(async state=>{
      if(!current)return;
      let next=state;
      if(state.shouldAutoStart)next=await guideRequest("start_auto");
      if(!current)return;
      setGuide(next);
      window.setTimeout(()=>showTab(tabForPath(window.location.pathname),next),220);
    }).catch(()=>undefined);
    return()=>{current=false;};
  },[showTab]);

  useEffect(()=>{
    window.setTimeout(()=>showTab(tabForPath(pathname)),180);
  },[pathname,showTab]);

  useEffect(()=>{
    const listener=(event:Event)=>{
      const tab=(event as CustomEvent<{tab?:ProductGuideTab}>).detail?.tab;
      if(tab)window.setTimeout(()=>showTab(tab),180);
    };
    window.addEventListener("ledgerlift:guide-tab",listener);
    return()=>window.removeEventListener("ledgerlift:guide-tab",listener);
  },[showTab]);

  const steps=activeTab?STEPS[activeTab]:[];
  const step=steps[stepIndex];
  useEffect(()=>{
    if(!step)return;
    let target:Element|null=null;
    const update=()=>{
      target=document.querySelector(step.target);
      setTargetRect(target?.getBoundingClientRect()??null);
    };
    target=document.querySelector(step.target);
    target?.scrollIntoView({behavior:"smooth",block:"center"});
    const timeout=window.setTimeout(update,180);
    window.addEventListener("resize",update);window.addEventListener("scroll",update,true);
    return()=>{window.clearTimeout(timeout);window.removeEventListener("resize",update);window.removeEventListener("scroll",update,true);};
  },[step]);

  const finishTab=async()=>{
    if(!activeTab||busy)return;setBusy(true);
    try{
      const next=await guideRequest("visit_tab",activeTab);setGuide(next);setActiveTab(null);
      if(next.status==="completed"){setNotice("Tutorial complete — you can replay it anytime from Product Guide.");window.setTimeout(()=>setNotice(""),5000);}
    }finally{setBusy(false);}
  };
  const skip=async()=>{
    if(busy)return;setBusy(true);
    try{const next=await guideRequest("skip");setGuide(next);setActiveTab(null);setNotice("Tutorial skipped. Replay it anytime from Product Guide.");window.setTimeout(()=>setNotice(""),5000);}
    finally{setBusy(false);}
  };

  const cardStyle=useMemo<CSSProperties>(()=>{
    if(!targetRect)return {};
    const width=Math.min(390,window.innerWidth-32);
    const left=targetRect.right+18+width<window.innerWidth?targetRect.right+18:Math.max(16,targetRect.left-width-18);
    const top=Math.min(Math.max(16,targetRect.top),window.innerHeight-330);
    return {left,top,width};
  },[targetRect]);

  if(!activeTab||!step)return notice?<div className="guide-notice" role="status">{notice}</div>:null;
  const tabPosition=guide?.eligibleTabs.indexOf(activeTab)??0;
  const progress=Math.round(((guide?.visitedTabs.length??0)/Math.max(1,guide?.eligibleTabs.length??1))*100);
  const last=stepIndex===steps.length-1;

  return <>
    <div className="guide-overlay" aria-hidden="true"/>
    {targetRect?<div className="guide-spotlight" style={{left:Math.max(6,targetRect.left-8),top:Math.max(6,targetRect.top-8),width:targetRect.width+16,height:targetRect.height+16}}/>:null}
    <section className={`guide-popover ${targetRect?"anchored":"centered"}`} style={cardStyle} role="dialog" aria-modal="true" aria-labelledby="guide-step-title" aria-describedby="guide-step-body">
      <div className="guide-popover-head"><span>LEDGERLIFT TUTORIAL</span><button onClick={skip} disabled={busy}>Skip tutorial</button></div>
      <div className="guide-progress" aria-label={`${progress}% of menu tabs completed`}><i style={{width:`${progress}%`}}/></div>
      <p className="guide-tab-label">Tab {tabPosition+1} of {guide?.eligibleTabs.length} · {TAB_LABELS[activeTab]}</p>
      <h2 id="guide-step-title">{step.title}</h2>
      <p id="guide-step-body">{step.body}</p>
      {step.tip?<div className="guide-tip"><b>Note</b><span>{step.tip}</span></div>:null}
      <div className="guide-step-dots" aria-label={`Step ${stepIndex+1} of ${steps.length}`}>{steps.map((_,index)=><i className={index===stepIndex?"active":index<stepIndex?"done":""} key={index}/>)}</div>
      <div className="guide-actions">
        <button className="secondary" disabled={stepIndex===0||busy} onClick={()=>setStepIndex(index=>Math.max(0,index-1))}>Back</button>
        <span>{stepIndex+1} / {steps.length}</span>
        <button className="primary" disabled={busy} onClick={()=>last?void finishTab():setStepIndex(index=>index+1)}>{busy?"Saving…":last?"Finish this tab":"Next"}</button>
      </div>
      {last?<small className="guide-next-tab">The next guide appears only after you switch to another menu tab.</small>:null}
    </section>
    {notice?<div className="guide-notice" role="status">{notice}</div>:null}
  </>;
}
