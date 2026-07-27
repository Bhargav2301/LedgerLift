"use client";

import Image from "next/image";
import Link from "next/link";
import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from "react";
import { buildGeneralTableCsv, buildGeneralTablesCsvArchive } from "../general-csv-export";
import { extractGeneralPdf, normalizeGeneralPdfSections, type GeneralPdfExtraction, type GeneralPdfTable } from "../general-pdf-extractor";
import { detectSensitiveDocument, maskSensitiveValue, type SensitiveDocumentFinding } from "../general-pdf-privacy";
import { loadPdfEditorPages, saveEditedPdf, type PdfEditorPage } from "../pdf-editor";
import { livePdfUtilityIds, pdfPageCount, runPdfUtility, type PdfUtilityInput, type PdfUtilityOutput } from "../pdf-utility-engine";
import { createOcrSession } from "../browser-ocr";

type PdfDocument={
  id:string;name:string;sourceFileName:string;fingerprint:string;pages:number;nativePages:number;scannedPages:number;
  status:"Ready"|"Needs review"|"Failed";tables:GeneralPdfTable[];warnings:string[];createdAt:string;updatedAt:string;
  cellConfidence:number;structureConfidence:number;sensitive:boolean;sensitiveKinds:string[];
  sourceStored:boolean;sourceSize:number;
};
type CurrentUser={name:string;email:string;role:"admin"|"operator"|"reviewer"|"manager";workspaceName:string};
type PendingUpload={file:File;bytes:Uint8Array;hash:string;result:GeneralPdfExtraction;findings:SensitiveDocumentFinding[]};
type ContentFilter="all"|"table"|"text";
type PdfToolMode="extract"|"convert"|"organize"|"security";
type UtilityTool={
  id:string;category:Exclude<PdfToolMode,"extract">;group:string;name:string;short:string;icon:string;
  accepts:string;multiple?:boolean;option:"none"|"image"|"split"|"compress"|"rotate"|"password"|"redact"|"connector";
};
type UtilityFile={id:string;file:File;input:PdfUtilityInput;size:string;pages:number};
type SavedUtilityOutput=PdfUtilityOutput&{id:string;tool:string};

const utilityTools:UtilityTool[]=[
  {id:"pdf-word",category:"convert",group:"Convert from PDF",name:"PDF to Word",short:"Reflow text and tables into an editable .docx.",icon:"W",accepts:"PDF",option:"none"},
  {id:"pdf-powerpoint",category:"convert",group:"Convert from PDF",name:"PDF to PowerPoint",short:"Create one editable slide per source page.",icon:"P",accepts:"PDF",option:"none"},
  {id:"pdf-image",category:"convert",group:"Convert from PDF",name:"PDF to Image",short:"Export every page as a JPG or PNG image.",icon:"IMG",accepts:"PDF",option:"image"},
  {id:"pdf-csv",category:"convert",group:"Convert from PDF",name:"PDF to CSV",short:"Extract table data into separate CSV files.",icon:"CSV",accepts:"PDF",option:"none"},
  {id:"pdf-text",category:"convert",group:"Convert from PDF",name:"PDF to Text",short:"Extract page-ordered plain text without reflow.",icon:"TXT",accepts:"PDF",option:"none"},
  {id:"pdf-sheets",category:"convert",group:"Convert from PDF",name:"PDF to Google Sheets",short:"Review tables before sending them to Sheets.",icon:"GS",accepts:"PDF",option:"connector"},
  {id:"accounting-push",category:"convert",group:"Convert from PDF",name:"Push to Accounting",short:"Map approved rows to supported accounting software.",icon:"AC",accepts:"PDF or CSV",option:"connector"},
  {id:"word-pdf",category:"convert",group:"Convert to PDF",name:"Word to PDF",short:"Create a fixed-layout PDF from a .docx file.",icon:"W→",accepts:"DOCX",option:"none"},
  {id:"excel-pdf",category:"convert",group:"Convert to PDF",name:"Excel to PDF",short:"Render selected workbook sheets as PDF pages.",icon:"X→",accepts:"XLSX",option:"none"},
  {id:"powerpoint-pdf",category:"convert",group:"Convert to PDF",name:"PowerPoint to PDF",short:"Render presentation slides as a single PDF.",icon:"P→",accepts:"PPTX",option:"none"},
  {id:"image-pdf",category:"convert",group:"Convert to PDF",name:"Image to PDF",short:"Combine JPG and PNG images into a PDF.",icon:"I→",accepts:"JPG or PNG",multiple:true,option:"image"},
  {id:"merge-pdf",category:"organize",group:"Organize & utility",name:"Merge PDF",short:"Combine PDFs in a controlled page order.",icon:"M",accepts:"PDF",multiple:true,option:"none"},
  {id:"split-pdf",category:"organize",group:"Organize & utility",name:"Split PDF",short:"Create separate PDFs from selected page ranges.",icon:"S",accepts:"PDF",option:"split"},
  {id:"compress-pdf",category:"organize",group:"Organize & utility",name:"Compress PDF",short:"Repack a PDF losslessly using compressed object streams.",icon:"C",accepts:"PDF",option:"compress"},
  {id:"rotate-pdf",category:"organize",group:"Organize & utility",name:"Rotate PDF",short:"Rotate whole source pages without altering content.",icon:"R",accepts:"PDF",option:"rotate"},
  {id:"remove-pages",category:"organize",group:"Organize & utility",name:"Remove PDF Pages",short:"Exclude selected pages from a new output copy.",icon:"−",accepts:"PDF",option:"split"},
  {id:"reorder-pdf",category:"organize",group:"Organize & utility",name:"Reorder PDF Pages",short:"Move whole pages into the required sequence.",icon:"↕",accepts:"PDF",option:"none"},
  {id:"protect-pdf",category:"security",group:"Security",name:"Protect PDF",short:"Add password protection to a user-authorized PDF.",icon:"LK",accepts:"PDF",option:"password"},
  {id:"unlock-pdf",category:"security",group:"Security",name:"Unlock PDF",short:"Remove a known password from an authorized file.",icon:"UL",accepts:"PDF",option:"password"},
  {id:"redact-pdf",category:"security",group:"Security",name:"Redact PDF",short:"Permanently mask selected sensitive content.",icon:"RD",accepts:"PDF",option:"redact"},
];

function UtilityIcon({label}:{label:string}){return <span className="pdf-utility-icon" aria-hidden="true">{label}</span>;}
const initialTool=(category:Exclude<PdfToolMode,"extract">)=>category==="organize"?"merge-pdf":utilityTools.find(tool=>tool.category===category)?.id||"";

function PdfUtilitiesWorkbench({category,currentUser}:{category:Exclude<PdfToolMode,"extract">;currentUser:CurrentUser}){
  const categoryTools=utilityTools.filter(tool=>tool.category===category);
  const [selectedId,setSelectedId]=useState(initialTool(category));
  const [files,setFiles]=useState<UtilityFile[]>([]),[editorPages,setEditorPages]=useState<PdfEditorPage[]>([]);
  const [dragged,setDragged]=useState<number|null>(null),[draggedPage,setDraggedPage]=useState<number|null>(null),[processing,setProcessing]=useState(false);
  const [outputs,setOutputs]=useState<SavedUtilityOutput[]>([]),[saved,setSaved]=useState<SavedUtilityOutput[]>([]);
  const [outputName,setOutputName]=useState("merged_document"),[pageRanges,setPageRanges]=useState("1-4, 5-end");
  const [imageFormat,setImageFormat]=useState<"png"|"jpg">("png"),[rotation,setRotation]=useState<90|180|270>(90),[notice,setNotice]=useState("");
  const inputRef=useRef<HTMLInputElement>(null);
  const selected=categoryTools.find(tool=>tool.id===selectedId)||categoryTools[0];
  const groups=[...new Set(categoryTools.map(tool=>tool.group))];
  const selectedIsLive=Boolean(selected&&livePdfUtilityIds.has(selected.id));

  function chooseTool(tool:UtilityTool){
    setSelectedId(tool.id);setFiles([]);setEditorPages([]);setOutputs([]);setNotice("");
    setOutputName(tool.id==="image-pdf"?"images_document":"merged_document");
    setPageRanges(tool.id==="remove-pages"?"3, 7-9":"1-4, 5-end");
  }
  async function addFiles(event:ChangeEvent<HTMLInputElement>){
    const picked=Array.from(event.target.files||[]);event.target.value="";if(!picked.length)return;
    setProcessing(true);setNotice("");
    try{
      const prepared:UtilityFile[]=[];
      for(let index=0;index<picked.length;index++){
        const file=picked[index];if(file.size>50*1024*1024)throw new Error(`${file.name} exceeds the 50 MB browser-processing limit`);
        const input={name:file.name,type:file.type,bytes:new Uint8Array(await file.arrayBuffer())};
        prepared.push({id:`file-${Date.now()}-${index}`,file,input,size:`${Math.max(.1,file.size/1024/1024).toFixed(1)} MB`,pages:await pdfPageCount(input)});
      }
      setFiles(current=>selected.multiple?[...current,...prepared]:prepared.slice(0,1));
      if(selected.id==="reorder-pdf"&&prepared[0])setEditorPages(await loadPdfEditorPages(prepared[0].input.bytes.slice()));
      else setEditorPages([]);
      setOutputs([]);
    }catch(reason){setNotice(reason instanceof Error?reason.message:"The selected file could not be read");}
    finally{setProcessing(false);}
  }
  function dropFile(event:DragEvent<HTMLLIElement>,to:number){
    event.preventDefault();if(dragged===null||dragged===to)return;
    setFiles(current=>{const next=[...current];const [item]=next.splice(dragged,1);next.splice(to,0,item);return next;});setDragged(null);setOutputs([]);
  }
  function dropPage(event:DragEvent<HTMLElement>,to:number){
    event.preventDefault();if(draggedPage===null||draggedPage===to)return;
    setEditorPages(current=>{const next=[...current];const [item]=next.splice(draggedPage,1);next.splice(to,0,item);return next;});setDraggedPage(null);setOutputs([]);
  }
  function movePage(index:number,direction:-1|1){
    const target=index+direction;if(target<0||target>=editorPages.length)return;
    setEditorPages(current=>{const next=[...current];const [item]=next.splice(index,1);next.splice(target,0,item);return next;});setOutputs([]);
  }
  async function processFiles(){
    if(!selectedIsLive){setNotice(`${selected.name} is still planned because its production engine is not configured.`);return;}
    if(!files.length){setNotice(`Add at least one ${selected.accepts} file first.`);return;}
    setProcessing(true);setNotice("");
    let ocrSession:Awaited<ReturnType<typeof createOcrSession>>|null=null;
    try{
      const results=await runPdfUtility(selected.id,files.map(item=>item.input),{outputName,pageRanges,imageFormat,rotation,pages:editorPages,ocrPage:async(page,pageNumber)=>{
        ocrSession??=await createOcrSession(progress=>setNotice(`OCR page ${progress.page} · ${progress.status} · ${Math.round(progress.progress*100)}%`));
        return ocrSession.processPage(page,pageNumber);
      }});
      const ready=results.map((result,index)=>({...result,id:`result-${Date.now()}-${index}`,tool:selected.name}));
      setOutputs(ready);setSaved(current=>[...ready,...current].slice(0,12));
      setNotice(`${ready.length} downloadable result${ready.length===1?" is":"s are"} ready. Processing stayed in this browser session.`);
    }catch(reason){setNotice(reason instanceof Error?reason.message:"Conversion failed");}
    finally{await ocrSession?.close();setProcessing(false);}
  }
  function removeSaved(id:string){setSaved(current=>current.filter(item=>item.id!==id));setOutputs(current=>current.filter(item=>item.id!==id));setNotice("Session result removed.");}
  function downloadOutput(output:SavedUtilityOutput){download(output.bytes,output.name,output.mime);setNotice(`${output.name} downloaded.`);}
  const accept=selected?.id==="image-pdf"?"image/png,image/jpeg,.png,.jpg,.jpeg":"application/pdf,.pdf";

  return <section className="pdf-utility-mockup" aria-label={`${category} PDF utility workbench`}>
    <div className="pdf-mockup-disclosure"><strong>{category==="security"?"Planned security engines":"Live where marked"}</strong><span>Live tools process file bytes in this browser session. Planned tools remain disabled until their rendering, connector, OCR, or cryptographic engine passes production validation.</span></div>
    <div className="pdf-utility-layout">
      <div className="pdf-utility-browser">
        <div className="pdf-utility-browser-head"><div><p className="eyebrow">{category.toUpperCase()} TOOLS</p><h2>{category==="convert"?"Convert documents":category==="organize"?"Organize PDF pages":"Protect sensitive documents"}</h2></div><span>{categoryTools.length} tools</span></div>
        {groups.map(group=><section className="pdf-tool-group" key={group}><h3>{group}</h3><div className="pdf-tool-grid">{categoryTools.filter(tool=>tool.group===group).map(tool=>{const live=livePdfUtilityIds.has(tool.id);return <button className={`pdf-tool-card ${selected?.id===tool.id?"active":""}`} key={tool.id} onClick={()=>chooseTool(tool)}><UtilityIcon label={tool.icon}/><strong>{tool.name}</strong><span>{tool.short}</span><em className={live?"live":""}>{live?"Live":"Planned"}</em></button>})}</div></section>)}
      </div>
      {selected?<aside className="pdf-utility-detail"><header><UtilityIcon label={selected.icon}/><div><p className="eyebrow">{selected.group}</p><h2>{selected.name}</h2><span>{selected.short}</span></div><b className={selectedIsLive?"live":""}>{selectedIsLive?"Live":"Planned"}</b></header>
        <div className="pdf-utility-isolation"><strong>Workspace isolated</strong><span>Files for {selected.name} stay inside {currentUser.workspaceName} and never enter bank-statement normalization.</span></div>
        <div className="pdf-tool-options"><strong>Options</strong>
          {selected.id==="merge-pdf"||selected.id==="image-pdf"?<label>Output filename<input value={outputName} onChange={event=>setOutputName(event.target.value)}/></label>:null}
          {selected.option==="split"?<label>{selected.id==="remove-pages"?"Pages to remove":"Output page ranges"}<input value={pageRanges} onChange={event=>setPageRanges(event.target.value)} placeholder={selected.id==="remove-pages"?"3, 7-9":"1-4, 5-8, 9-end"}/></label>:null}
          {selected.option==="compress"?<div className="pdf-option-note">Lossless repack compresses PDF object streams and preserves source image quality. Some already-optimized files may not become smaller.</div>:null}
          {selected.option==="image"&&selected.id==="pdf-image"?<label>Output format<select value={imageFormat} onChange={event=>setImageFormat(event.target.value as "png"|"jpg")}><option value="png">PNG</option><option value="jpg">JPG</option></select></label>:null}
          {selected.option==="rotate"?<label>Rotate every page<select value={rotation} onChange={event=>setRotation(Number(event.target.value) as 90|180|270)}><option value={90}>90° clockwise</option><option value={180}>180°</option><option value={270}>270° clockwise</option></select></label>:null}
          {selected.id==="pdf-word"?<div className="pdf-option-note">The DOCX is an extraction transcript with source-page labels, not a source-faithful replacement for an official document.</div>:null}
          {!selectedIsLive?<div className="pdf-option-note">{selected.option==="connector"?"A verified administrator must authorize a real destination connector before data can leave LedgerLift.":selected.option==="password"?"Password encryption and decryption need an audited cryptographic engine with explicit ownership confirmation.":selected.option==="redact"?"Permanent redaction needs visual box review and removal of underlying content, metadata, and hidden layers.":"This conversion needs a production-grade Office rendering engine before it can be enabled."}</div>:null}
        </div>
        <button className="pdf-utility-dropzone" disabled={!selectedIsLive||processing} onClick={()=>inputRef.current?.click()}><input ref={inputRef} type="file" accept={accept} hidden multiple={Boolean(selected.multiple)} onChange={addFiles}/><UtilityIcon label="＋"/><strong>{selectedIsLive?`Drop ${selected.accepts} ${selected.multiple?"files":"file"} here`:`${selected.name} is not enabled yet`}</strong><span>{selectedIsLive?<>or <u>Browse files</u> · up to 50 MB each</>:"The card remains visible so readiness is transparent."}</span></button>
        {files.length?<div className="pdf-mock-file-list"><div><strong>{selected.multiple?"Processing order":"Selected file"}</strong><span>{files.length} file{files.length===1?"":"s"}</span></div><ol>{files.map((item,index)=><li key={item.id} draggable={Boolean(selected.multiple)} onDragStart={()=>setDragged(index)} onDragOver={event=>event.preventDefault()} onDrop={event=>dropFile(event,index)}><span className="pdf-file-handle">{selected.multiple?"⋮⋮":index+1}</span><div><strong>{item.file.name}</strong><span>{item.size} · {item.pages} page{item.pages===1?"":"s"}</span></div>{selected.multiple?<div><button disabled={index===0} onClick={()=>{setFiles(current=>{const next=[...current];const [file]=next.splice(index,1);next.splice(index-1,0,file);return next;});setOutputs([])}} aria-label={`Move ${item.file.name} earlier`}>↑</button><button disabled={index===files.length-1} onClick={()=>{setFiles(current=>{const next=[...current];const [file]=next.splice(index,1);next.splice(index+1,0,file);return next;});setOutputs([])}} aria-label={`Move ${item.file.name} later`}>↓</button></div>:null}<button className="danger" onClick={()=>{setFiles(current=>current.filter(file=>file.id!==item.id));setOutputs([]);if(selected.id==="reorder-pdf")setEditorPages([])}} aria-label={`Remove ${item.file.name}`}>×</button></li>)}</ol></div>:null}
        {selected.id==="reorder-pdf"&&editorPages.length?<section className="pdf-utility-page-order"><header><strong>Page order and orientation</strong><span>Drag pages or use the controls.</span></header><div>{editorPages.map((page,index)=><article key={page.id} draggable onDragStart={()=>setDraggedPage(index)} onDragOver={event=>event.preventDefault()} onDrop={event=>dropPage(event,index)}><Image unoptimized width={96} height={96} src={page.thumbnail} alt={`Source page ${page.pageNumber}`}/><strong>Page {page.pageNumber}</strong><span>{page.rotation?"Rotated 90°":"Original"}</span><div><button disabled={index===0} onClick={()=>movePage(index,-1)}>↑</button><button disabled={index===editorPages.length-1} onClick={()=>movePage(index,1)}>↓</button><button onClick={()=>{setEditorPages(current=>current.map((item,itemIndex)=>itemIndex===index?{...item,rotation:(item.rotation+90)%360}:item));setOutputs([])}}>Rotate</button></div></article>)}</div></section>:null}
        <button className="primary pdf-preview-result" disabled={!selectedIsLive||processing||!files.length} onClick={processFiles}>{processing?"Processing locally…":selectedIsLive?"Create downloadable result":"Engine not available"}</button>
        {outputs.map(output=><div className="pdf-utility-result" key={output.id}><span className="status ready">Ready</span><div><strong>{output.name}</strong><small>{output.summary}</small></div><button onClick={()=>downloadOutput(output)}>Download</button></div>)}
        <section className="pdf-saved-utility"><header><div><strong>Session results</strong><span>{saved.length} recent</span></div></header>{saved.map(item=><article key={item.id}><div><strong>{item.name}</strong><span>{item.tool} · {item.summary}</span></div><span className="status ready">Ready</span><button onClick={()=>downloadOutput(item)}>Download</button><button className="danger" onClick={()=>removeSaved(item.id)}>Delete</button></article>)}{!saved.length?<p>No completed conversions in this browser session.</p>:null}</section>
        {notice?<div className="pdf-mock-notice" role="status">{notice}</div>:null}
      </aside>:null}
    </div>
  </section>;
}

function download(bytes:Uint8Array,fileName:string,type:string){
  const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
  const url=URL.createObjectURL(new Blob([data],{type}));
  const anchor=document.createElement("a");
  anchor.href=url;anchor.download=fileName;document.body.append(anchor);anchor.click();anchor.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url),500);
}
async function fingerprint(bytes:Uint8Array){
  const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;
  const digest=await crypto.subtle.digest("SHA-256",buffer);
  return Array.from(new Uint8Array(digest)).map(value=>value.toString(16).padStart(2,"0")).join("");
}
const initials=(value:string)=>value.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase();
const safeName=(value:string)=>value.replace(/[^a-z0-9 ._-]/gi,"_").trim()||"extracted_document";
const average=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/Math.max(1,values.length);
function normalizeDocument(document:PdfDocument){
  const tables=normalizeGeneralPdfSections(document.tables||[]);
  return {
    ...document,tables,
    cellConfidence:Number(document.cellConfidence)||average(tables.map(item=>item.cellConfidence??item.confidence)),
    structureConfidence:Number(document.structureConfidence)||average(tables.map(item=>item.structureConfidence??item.confidence)),
    sensitiveKinds:Array.isArray(document.sensitiveKinds)?document.sensitiveKinds:[],
    sourceStored:Boolean(document.sourceStored),
  };
}
function documentMetrics(tables:GeneralPdfTable[]){
  return {
    cellConfidence:average(tables.map(item=>item.cellConfidence??item.confidence)),
    structureConfidence:average(tables.map(item=>item.structureConfidence??item.confidence)),
  };
}
function sectionText(section:GeneralPdfTable){
  return section.text||section.rows.map(row=>row.join("\t")).join("\n");
}
function pageForSection(section:GeneralPdfTable){
  return section.sourcePages?.[0]||section.page||1;
}

export default function PdfToolsClient({currentUser}:{currentUser:CurrentUser}){
  const [documents,setDocuments]=useState<PdfDocument[]>([]),[active,setActive]=useState<PdfDocument|null>(null);
  const [workspaceMode,setWorkspaceMode]=useState<PdfToolMode>("extract");
  const [busy,setBusy]=useState(""),[notice,setNotice]=useState(""),[error,setError]=useState("");
  const [sourceUrl,setSourceUrl]=useState(""),[sourceBytes,setSourceBytes]=useState<Uint8Array|null>(null),[previewPage,setPreviewPage]=useState(1);
  const [pdfPages,setPdfPages]=useState<PdfEditorPage[]>([]);
  const [retainSource,setRetainSource]=useState(false),[pendingUpload,setPendingUpload]=useState<PendingUpload|null>(null);
  const [revealedSensitive,setRevealedSensitive]=useState<Set<string>>(new Set());
  const [contentQuery,setContentQuery]=useState(""),[contentFilter,setContentFilter]=useState<ContentFilter>("all"),[pageFilter,setPageFilter]=useState(0);
  const [ocrProgress,setOcrProgress]=useState("");
  const extractInput=useRef<HTMLInputElement>(null),attachInput=useRef<HTMLInputElement>(null);
  const sensitiveHidden=Boolean(active?.sensitive&&!revealedSensitive.has(active.id));
  const tableSections=active?.tables.filter(section=>section.kind==="table")||[];
  const contentRows=active?.tables.reduce((sum,section)=>sum+(section.kind==="table"?section.rows.length:sectionText(section).split(/\n/).filter(Boolean).length),0)||0;
  const pageGroups=useMemo(()=>{
    if(!active)return [] as Array<{page:number;sections:Array<{section:GeneralPdfTable;index:number}>}>;
    const needle=contentQuery.trim().toLowerCase();
    return Array.from({length:Math.max(1,active.pages)},(_,offset)=>{
      const page=offset+1;
      const sections=active.tables.map((section,index)=>({section,index})).filter(({section})=>{
        if(pageForSection(section)!==page)return false;
        if(contentFilter!=="all"&&section.kind!==contentFilter)return false;
        const haystack=`${section.title} ${section.columns.join(" ")} ${sectionText(section)}`.toLowerCase();
        return !needle||haystack.includes(needle);
      });
      return {page,sections};
    }).filter(group=>(pageFilter===0||group.page===pageFilter)&&(group.sections.length>0||pageFilter===group.page));
  },[active,contentFilter,contentQuery,pageFilter]);

  useEffect(()=>{
    fetch("/api/pdf-documents",{cache:"no-store"}).then(async response=>({response,payload:await response.json()})).then(({response,payload})=>{
      if(!response.ok)throw new Error(payload.error||"Could not load PDF documents");
      setDocuments((payload.documents||[]).map(normalizeDocument));
    }).catch(reason=>setError(reason instanceof Error?reason.message:"Could not load PDF documents"));
  },[]);
  useEffect(()=>()=>{if(sourceUrl)URL.revokeObjectURL(sourceUrl);},[sourceUrl]);

  function flash(message:string){setNotice(message);window.setTimeout(()=>setNotice(""),4200);}
  function clearSource(){
    if(sourceUrl)URL.revokeObjectURL(sourceUrl);
    setSourceUrl("");setSourceBytes(null);setPdfPages([]);setPreviewPage(1);
  }
  function replaceDocument(document:PdfDocument){
    const normalized=normalizeDocument(document);
    setDocuments(current=>current.map(item=>item.id===normalized.id?normalized:item));
    setActive(normalized);
  }
  function replaceTables(tables:GeneralPdfTable[]){
    if(!active)return;
    const normalized=normalizeGeneralPdfSections(tables),metrics=documentMetrics(normalized);
    replaceDocument({...active,tables:normalized,...metrics,status:normalized.some(item=>item.reviewRequired)?"Needs review":"Ready"});
  }
  async function prepareSource(file:File,bytes:Uint8Array){
    const pages=await loadPdfEditorPages(bytes.slice());
    if(sourceUrl)URL.revokeObjectURL(sourceUrl);
    setSourceUrl(URL.createObjectURL(file));setSourceBytes(bytes.slice());setPdfPages(pages);setPreviewPage(1);
  }
  async function uploadStoredSource(documentId:string,file:File){
    const form=new FormData();form.set("documentId",documentId);form.set("file",file);
    const response=await fetch("/api/pdf-documents/source",{method:"PUT",body:form}),payload=await response.json();
    if(!response.ok)throw new Error(payload.error||"Could not retain the source PDF");
    setDocuments(current=>current.map(item=>item.id===documentId?{...item,sourceStored:true,sourceSize:file.size}:item));
    setActive(current=>current?.id===documentId?{...current,sourceStored:true,sourceSize:file.size}:current);
  }
  async function persistExtraction(pending:PendingUpload){
    const {file,bytes,hash,result,findings}=pending,requiresReview=result.tables.some(section=>section.reviewRequired);
    const body={
      id:`pdf-${Date.now()}-${hash.slice(0,8)}`,name:file.name.replace(/\.pdf$/i,""),sourceFileName:file.name,fingerprint:hash,...result,
      status:result.tables.length?(requiresReview?"Needs review":"Ready"):"Failed",sensitive:Boolean(findings.length),sensitiveKinds:findings.map(item=>item.kind),
    };
    const response=await fetch("/api/pdf-documents",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),payload=await response.json();
    if(!response.ok)throw new Error(payload.error||"Could not save extracted PDF");
    const document=normalizeDocument(payload.document);
    if(retainSource)await uploadStoredSource(document.id,file);
    const retained={...document,sourceStored:retainSource,sourceSize:retainSource?file.size:0};
    setDocuments(current=>[retained,...current.filter(item=>item.id!==document.id)]);setActive(retained);
    setPageFilter(0);setContentFilter("all");setContentQuery("");
    if(findings.length)setRevealedSensitive(current=>{const next=new Set(current);next.delete(document.id);return next;});
    await prepareSource(file,bytes);
    flash(`Text extracted in page order${retainSource?" with the encrypted source retained":""}`);
  }
  async function uploadForExtraction(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0];event.target.value="";if(!file)return;
    if(file.size>50*1024*1024){setError("PDFs must be 50 MB or smaller");return;}
    setBusy("extract");setError("");
    let ocrSession:Awaited<ReturnType<typeof createOcrSession>>|null=null;
    try{
      const bytes=new Uint8Array(await file.arrayBuffer()),hash=await fingerprint(bytes);
      const result=await extractGeneralPdf(bytes.slice(),undefined,{ocrPage:async(page,pageNumber)=>{
        ocrSession??=await createOcrSession(progress=>setOcrProgress(`Page ${progress.page}: ${progress.status} · ${Math.round(progress.progress*100)}% · ${progress.engine}`));
        return ocrSession.processPage(page,pageNumber);
      }}),findings=detectSensitiveDocument(result.tables),pending={file,bytes,hash,result,findings};
      if(findings.length){setPendingUpload(pending);await prepareSource(file,bytes);return;}
      await persistExtraction(pending);
    }catch(reason){setError(reason instanceof Error?reason.message:"PDF extraction failed");}finally{await ocrSession?.close();setBusy("");setOcrProgress("");}
  }
  async function confirmSensitiveUpload(){
    if(!pendingUpload)return;setBusy("sensitive-save");setError("");
    try{await persistExtraction(pendingUpload);setPendingUpload(null);}
    catch(reason){setError(reason instanceof Error?reason.message:"Could not save the sensitive document");}
    finally{setBusy("");}
  }
  async function loadStoredSource(document:PdfDocument){
    if(!document.sourceStored)return;
    setBusy("preview");setError("");
    try{
      const response=await fetch(`/api/pdf-documents/source?id=${encodeURIComponent(document.id)}`,{cache:"no-store"});
      if(!response.ok){const payload=await response.json();throw new Error(payload.error||"Could not load the stored source");}
      const blob=await response.blob(),file=new File([blob],document.sourceFileName,{type:"application/pdf"}),bytes=new Uint8Array(await blob.arrayBuffer());
      await prepareSource(file,bytes);
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not load the stored source");}
    finally{setBusy("");}
  }
  async function openDocument(document:PdfDocument){
    const normalized=normalizeDocument(document);
    setActive(normalized);setPageFilter(0);setContentFilter("all");setContentQuery("");clearSource();
    if(normalized.sourceStored)await loadStoredSource(normalized);
  }
  async function attachSourcePreview(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0];event.target.value="";if(!file||!active)return;
    setBusy("preview");setError("");
    try{
      const bytes=new Uint8Array(await file.arrayBuffer()),hash=await fingerprint(bytes);
      if(hash!==active.fingerprint)throw new Error("This PDF does not match the saved extraction. Attach the original source file.");
      await prepareSource(file,bytes);
      if(retainSource&&!active.sourceStored)await uploadStoredSource(active.id,file);
      flash(retainSource&&!active.sourceStored?"Source attached and retained":"Original source attached for this session");
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not attach the source PDF");}
    finally{setBusy("");}
  }
  async function removeStoredSource(){
    if(!active?.sourceStored)return;setBusy("remove-source");setError("");
    try{
      const response=await fetch(`/api/pdf-documents/source?id=${encodeURIComponent(active.id)}`,{method:"DELETE"}),payload=await response.json();
      if(!response.ok)throw new Error(payload.error||"Could not delete the stored source");
      replaceDocument({...active,sourceStored:false,sourceSize:0});clearSource();flash("Stored source deleted; extracted text remains available");
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not delete the stored source");}
    finally{setBusy("");}
  }
  function updateCell(sectionId:string,row:number,column:number,value:string){
    if(!active)return;
    replaceTables(active.tables.map(section=>section.id===sectionId?{
      ...section,rows:section.rows.map((item,index)=>index===row?item.map((cell,cellIndex)=>cellIndex===column?value:cell):item),
    }:section));
  }
  function updateHeader(sectionId:string,column:number,value:string){
    if(!active)return;
    replaceTables(active.tables.map(section=>section.id===sectionId?{
      ...section,columns:section.columns.map((item,index)=>index===column?value:item),inferredHeaders:false,
    }:section));
  }
  async function copyValue(value:string,label:string){
    try{await navigator.clipboard.writeText(value);flash(`${label} copied`);}
    catch{setError("Clipboard access is unavailable. Select the text and copy it manually.");}
  }
  async function saveCorrections(){
    if(!active)return;setBusy("save");setError("");
    try{
      const metrics=documentMetrics(active.tables),status=active.tables.some(section=>section.reviewRequired)?"Needs review":"Ready";
      const response=await fetch("/api/pdf-documents",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({id:active.id,tables:active.tables,status,...metrics,correctionMode:"transcription-only"})}),payload=await response.json();
      if(!response.ok)throw new Error(payload.error||"Could not save table corrections");
      replaceDocument(payload.document);flash("Table transcription corrections saved");
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not save table corrections");}
    finally{setBusy("");}
  }
  async function recordExport(fileName:string,format:"pdf"|"csv",rowCount:number,status:"completed"|"failed"){
    if(!active)return;
    await fetch("/api/pdf-exports",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({documentId:active.id,fileName,format,rowCount,status})});
  }
  async function exportTable(section:GeneralPdfTable,index:number){
    if(!active||section.kind!=="table"||sensitiveHidden)return;
    const fileName=`${safeName(active.name)}_page_${pageForSection(section)}_table_${index+1}.csv`;
    try{
      download(buildGeneralTableCsv(section),fileName,"text/csv;charset=utf-8");
      await recordExport(fileName,"csv",section.rows.length,"completed");
      flash(`${fileName} downloaded`);
    }catch(reason){
      await recordExport(fileName,"csv",section.rows.length,"failed").catch(()=>undefined);
      setError(reason instanceof Error?reason.message:"Could not export the table");
    }
  }
  async function exportAllTables(){
    if(!active||!tableSections.length||sensitiveHidden)return;
    const fileName=tableSections.length===1?`${safeName(active.name)}_tables.csv`:`${safeName(active.name)}_tables_csv.zip`;
    try{
      const bytes=tableSections.length===1?buildGeneralTableCsv(tableSections[0]):buildGeneralTablesCsvArchive(active.name,tableSections);
      download(bytes,fileName,tableSections.length===1?"text/csv;charset=utf-8":"application/zip");
      await recordExport(fileName,"csv",tableSections.reduce((sum,section)=>sum+section.rows.length,0),"completed");
      flash(`${tableSections.length} table${tableSections.length===1?"":"s"} exported without narrative text`);
    }catch(reason){
      await recordExport(fileName,"csv",tableSections.reduce((sum,section)=>sum+section.rows.length,0),"failed").catch(()=>undefined);
      setError(reason instanceof Error?reason.message:"Could not export the tables");
    }
  }
  async function exportOrganizedPdf(){
    if(!active||!sourceBytes||!pdfPages.length)return;
    const fileName=`${safeName(active.name)}_page_organized.pdf`;
    setBusy("pdf-export");setError("");
    try{
      const bytes=await saveEditedPdf(sourceBytes.slice(),pdfPages);
      download(bytes,fileName,"application/pdf");
      await recordExport(fileName,"pdf",pdfPages.length,"completed");
      flash("Page-organized PDF exported; source page content was not altered");
    }catch(reason){
      await recordExport(fileName,"pdf",pdfPages.length,"failed").catch(()=>undefined);
      setError(reason instanceof Error?reason.message:"Could not export the page-organized PDF");
    }finally{setBusy("");}
  }
  function movePdfPage(index:number,direction:-1|1){
    const target=index+direction;if(target<0||target>=pdfPages.length)return;
    setPdfPages(current=>{const pages=[...current],[page]=pages.splice(index,1);pages.splice(target,0,page);return pages;});
  }
  function togglePdfOrientation(index:number){
    setPdfPages(current=>current.map((page,pageIndex)=>pageIndex===index?{...page,rotation:page.rotation===90?0:90}:page));
  }
  async function deleteDocument(){
    if(!active)return;
    const response=await fetch("/api/pdf-documents",{method:"DELETE",headers:{"content-type":"application/json"},body:JSON.stringify({ids:[active.id]})});
    if(!response.ok){setError("Could not delete the PDF extraction");return;}
    setDocuments(current=>current.filter(item=>item.id!==active.id));setActive(null);clearSource();flash("Saved extraction and retained source deleted");
  }

  return <div className="app-shell pdf-tools-shell">
    <aside className="sidebar"><div className="brand"><span className="brand-mark">LL</span><span>LedgerLift</span></div><nav aria-label="PDF tools navigation"><Link className="nav-item" href="/">Bank statements</Link><button className="nav-item active">PDF tools</button><Link className="nav-item" href="/settings">Settings</Link>{currentUser.role==="admin"?<Link className="nav-item" href="/admin">Admin</Link>:null}</nav><div className="sidebar-note"><div><strong>Workspace isolated</strong><span>General PDF content stays inside {currentUser.workspaceName} and never enters bank-statement normalization.</span></div></div><div className="firm-switch"><span className="avatar">{initials(currentUser.workspaceName)}</span><span><strong>{currentUser.workspaceName}</strong><small>{currentUser.role} workspace</small></span></div></aside>
    <main className="main"><header className="topbar"><div className="crumb">Workspace / <strong>PDF tools</strong></div><div className="top-actions"><span className="user-email">{currentUser.email}</span><span className="avatar light">{initials(currentUser.name)}</span></div></header>
      <section className="content pdf-tools-content">
        <div className="page-heading pdf-tools-heading"><div><p className="eyebrow">GENERAL DOCUMENT WORKSPACE</p><h1>Extract, convert, organize, and protect</h1><p>Use source-safe extraction and the utilities marked Live. Planned cards remain disabled until their production engines are validated.</p>{ocrProgress?<small className="ocr-live-progress" role="status">{ocrProgress}</small>:null}</div>{workspaceMode==="extract"?<button className="primary" onClick={()=>extractInput.current?.click()} disabled={!!busy}><input ref={extractInput} type="file" accept="application/pdf,.pdf" hidden onChange={uploadForExtraction}/><input ref={attachInput} type="file" accept="application/pdf,.pdf" hidden onChange={attachSourcePreview}/>{busy==="extract"?(ocrProgress?"Running OCR…":"Extracting text…"):"Upload PDF"}</button>:null}</div>
        <nav className="pdf-workspace-tabs" aria-label="PDF tool groups">{(["extract","convert","organize","security"] as PdfToolMode[]).map(mode=><button key={mode} className={workspaceMode===mode?"active":""} aria-pressed={workspaceMode===mode} onClick={()=>setWorkspaceMode(mode)}>{mode[0].toUpperCase()+mode.slice(1)}</button>)}</nav>
        {workspaceMode==="extract"?<>
        <div className="pdf-scope-notice"><strong>Source-content editing is disabled</strong><span>Corrections apply only to extracted table transcription. The PDF export can only reorder or rotate original pages; it cannot alter text, images, signatures, or identifiers.</span></div>
        <div className="pdf-retention-disclosure"><strong>Source comparison choice</strong><span>Extracted text is saved. Original PDF bytes are retained only when you opt in, stored in workspace-isolated object storage, and deletable anytime.</span></div>
        <section className="pdf-capability-strip" aria-label="PDF tool capability status">
          <article><span className="pdf-capability-status live">Live</span><strong>General documents</strong><small>Tables and page-ordered text from invoices, ledgers, and reports.</small></article>
          <article><span className="pdf-capability-status live">Live</span><strong>CSV table export</strong><small>Copy or correct extracted tables and export them individually or together.</small></article>
          <article><span className="pdf-capability-status live">Live</span><strong>OCR for scans</strong><small>Scan-only pages use PaddleOCR when configured, with a private browser fallback and mandatory review for uncertain text.</small></article>
          <article><span className="pdf-capability-status planned">Planned</span><strong>Batch conversion</strong><small>The workspace queue exists, but multi-file general conversion is not enabled yet.</small></article>
        </section>
        {error?<div className="settings-alert error" role="alert">{error}<button onClick={()=>setError("")} aria-label="Dismiss error">×</button></div>:null}
        <div className="pdf-extract-layout"><section className="pdf-document-list"><button className="pdf-upload-row" onClick={()=>extractInput.current?.click()} disabled={!!busy}><strong>{busy==="extract"?(ocrProgress?"Recognizing scanned pages…":"Reading every page…"):"Upload a general PDF"}</strong><span>Native text is used first. Scan-only pages are recognized automatically and remain reviewable in source-page order.</span></button>
          <label className="pdf-retention-choice"><input type="checkbox" checked={retainSource} onChange={event=>setRetainSource(event.target.checked)}/><span><strong>Keep source PDF for comparison</strong><small>Workspace-isolated and deletable anytime. Leave off for session-only preview.</small></span></label>
          <div className="pdf-list-head"><strong>Saved extractions</strong><span>{documents.length}</span></div>
          {documents.map(document=><button className={active?.id===document.id?"active":""} key={document.id} onClick={()=>void openDocument(document)}><strong>{document.name}</strong><span>{document.pages} pages · {document.tables.filter(item=>item.kind==="table").length} tables · {document.status}</span><em>{document.sensitive?"Sensitive":document.sourceStored?"Source retained":"Extraction only"}</em></button>)}
          {!documents.length?<p className="pdf-empty-copy">No general PDF extractions in this workspace. Source retention is off unless you enable it before upload.</p>:null}
        </section>
        <section className="pdf-table-workbench">{active?<><div className="pdf-workbench-head"><div><strong className="pdf-static-document-name">{active.name}</strong><span>{active.pages} pages · {contentRows.toLocaleString("en-IN")} extracted lines/rows · {tableSections.length} tables</span><div className="pdf-confidence-pair"><b>{active.cellConfidence.toFixed(0)}% text confidence</b><b className={active.structureConfidence<75?"low":""}>{active.structureConfidence.toFixed(0)}% structure confidence</b>{active.sensitive?<b className="sensitive">Sensitive · {active.sensitiveKinds.join(", ")}</b>:null}</div></div><div className="pdf-export-control"><button className="secondary" onClick={deleteDocument}>Delete</button><button className="secondary" disabled={busy==="save"} onClick={saveCorrections}>{busy==="save"?"Saving…":"Save table corrections"}</button><button className="primary" disabled={!tableSections.length||sensitiveHidden} title={sensitiveHidden?"Reveal sensitive values before exporting":undefined} onClick={exportAllTables}>Export tables as CSV</button></div></div>
          {active.warnings.length?<div className="warning-strip"><span>{active.warnings.slice(0,4).join(" · ")}{active.warnings.length>4?` · +${active.warnings.length-4} more`:""}</span></div>:null}
          {pdfPages.length?<section className="pdf-page-export-settings"><header><div><strong>Page order &amp; orientation</strong><span>Only whole source pages are moved or rotated. Their content remains unchanged.</span></div><button className="primary compact" disabled={busy==="pdf-export"} onClick={exportOrganizedPdf}>{busy==="pdf-export"?"Exporting…":"Export organized PDF"}</button></header><div>{pdfPages.map((page,index)=><article key={page.id}><Image unoptimized width={96} height={96} src={page.thumbnail} alt={`Source page ${page.pageNumber}`}/><span>Source page {page.pageNumber}</span><small>{page.rotation===90?"Rotated 90°":"Original orientation"}</small><div><button disabled={index===0} aria-label={`Move source page ${page.pageNumber} earlier`} onClick={()=>movePdfPage(index,-1)}>↑</button><button disabled={index===pdfPages.length-1} aria-label={`Move source page ${page.pageNumber} later`} onClick={()=>movePdfPage(index,1)}>↓</button><button aria-label={`Rotate source page ${page.pageNumber}`} onClick={()=>togglePdfOrientation(index)}>Rotate</button></div></article>)}</div></section>:null}
          <div className="pdf-review-split"><aside className="pdf-source-pane"><div className="pdf-source-toolbar"><div><strong>Original source PDF</strong><span>{active.sourceStored?"Retained source":sourceUrl?"Session source":"No source attached"}</span></div>{sourceUrl?<div className="page-filter"><button disabled={previewPage<=1} onClick={()=>setPreviewPage(page=>Math.max(1,page-1))}>‹</button><select aria-label="Preview source page" value={previewPage} onChange={event=>setPreviewPage(Number(event.target.value))}>{Array.from({length:Math.max(1,active.pages)},(_,index)=><option value={index+1} key={index+1}>Page {index+1}</option>)}</select><button disabled={previewPage>=active.pages} onClick={()=>setPreviewPage(page=>Math.min(active.pages,page+1))}>›</button></div>:<button className="secondary compact" disabled={busy==="preview"} onClick={()=>active.sourceStored?void loadStoredSource(active):attachInput.current?.click()}>{busy==="preview"?"Loading…":active.sourceStored?"Load source":"Attach source"}</button>}</div>
            {active.sourceStored?<button className="pdf-remove-source" disabled={busy==="remove-source"} onClick={removeStoredSource}>{busy==="remove-source"?"Deleting retained source…":"Delete retained source PDF"}</button>:null}
            {sourceUrl&&!sensitiveHidden?<iframe title={`Source PDF page ${previewPage}`} src={`${sourceUrl}#page=${previewPage}&zoom=page-fit&toolbar=0`}/>:sourceUrl&&sensitiveHidden?<div className="pdf-sensitive-gate"><strong>Sensitive preview masked</strong><span>Reveal the source and extracted identifiers for this session only.</span><button className="secondary" onClick={()=>setRevealedSensitive(current=>new Set(current).add(active.id))}>Reveal sensitive content</button></div>:<div className="pdf-source-empty"><strong>{active.sourceStored?"Stored source is available":"Source comparison is unavailable"}</strong><span>{active.sourceStored?"Load the retained source PDF to restore comparison.":"Attach the matching original PDF for this session."}</span></div>}</aside>
          <div className="pdf-pagewise-document"><div className="pdf-document-banner"><span>PAGE-ORDERED EXTRACTION</span><strong>{active.name}</strong><small>Narrative text is copy-only. Table headers and cells can be corrected as transcription data; no correction changes the source PDF.</small>{active.sensitive?<button onClick={()=>setRevealedSensitive(current=>{const next=new Set(current);if(next.has(active.id))next.delete(active.id);else next.add(active.id);return next;})}>{sensitiveHidden?"Reveal sensitive values":"Mask sensitive values"}</button>:null}</div>
            <div className="pdf-section-toolbar"><div className="search"><input aria-label="Search extracted content" placeholder="Search extracted text or table values" value={contentQuery} onChange={event=>setContentQuery(event.target.value)}/></div><select aria-label="Filter source page" value={pageFilter} onChange={event=>{const page=Number(event.target.value);setPageFilter(page);if(page)setPreviewPage(page);}}><option value={0}>All pages</option>{Array.from({length:Math.max(1,active.pages)},(_,index)=><option value={index+1} key={index+1}>Page {index+1}</option>)}</select><select aria-label="Filter extracted content type" value={contentFilter} onChange={event=>setContentFilter(event.target.value as ContentFilter)}><option value="all">All content</option><option value="table">Tables only</option><option value="text">Text only</option></select><span>{pageGroups.length} page{pageGroups.length===1?"":"s"} shown</span></div>
            {pageGroups.map(group=><section className="pdf-page-group" key={group.page} onFocus={()=>setPreviewPage(group.page)}><header><div><strong>Page {group.page}</strong><span>{group.sections.length} extracted section{group.sections.length===1?"":"s"}</span></div><button onClick={()=>setPreviewPage(group.page)}>Show source page</button></header>
              {group.sections.map(({section,index})=>{
                const rawText=sectionText(section),text=sensitiveHidden?maskSensitiveValue(rawText):rawText;
                return <article className={`pdf-readonly-section ${section.reviewRequired?"review-required":""}`} key={section.id}>
                  <div className="pdf-readonly-section-head"><div><strong>{section.title}</strong><span>{section.kind==="table"?"Table":"Text"} · {section.cellConfidence??section.confidence}% text confidence · {section.structureConfidence??section.confidence}% structure</span></div><div>{section.kind==="table"?<button onClick={()=>copyValue([section.columns,...section.rows].map(row=>row.join("\t")).join("\n"),"Table")}>Copy table</button>:<button onClick={()=>copyValue(text,"Text")}>Copy text</button>}{section.kind==="table"?<button disabled={sensitiveHidden} title={sensitiveHidden?"Reveal sensitive values before exporting":undefined} onClick={()=>void exportTable(section,index)}>Export CSV</button>:null}</div></div>
                  {section.reviewRequired?<div className="pdf-review-note"><strong>Review</strong><span>{section.fallbackReason||"Low-confidence extraction; compare with the source page."}</span></div>:null}
                  {section.kind==="text"?<pre className="pdf-copy-text" tabIndex={0}>{text||"No machine-readable text was found on this page."}</pre>:<div className="pdf-grid-scroll"><table className="pdf-data-grid"><thead><tr>{section.columns.map((column,columnIndex)=><th key={columnIndex}><input aria-label={`Page ${group.page}, table ${index+1}, column ${columnIndex+1} header`} readOnly={sensitiveHidden} value={sensitiveHidden?maskSensitiveValue(column):column} onChange={event=>updateHeader(section.id,columnIndex,event.target.value)}/></th>)}</tr></thead><tbody>{section.rows.map((row,rowIndex)=><tr key={rowIndex}>{section.columns.map((_,columnIndex)=><td key={columnIndex}><input aria-label={`Page ${group.page}, table ${index+1}, row ${rowIndex+1}, column ${columnIndex+1}`} readOnly={sensitiveHidden} value={sensitiveHidden?maskSensitiveValue(row[columnIndex]||""):row[columnIndex]||""} onChange={event=>updateCell(section.id,rowIndex,columnIndex,event.target.value)}/></td>)}</tr>)}</tbody></table></div>}
                </article>;
              })}
              {!group.sections.length?<div className="pdf-page-empty">No extracted content matches this page and filter.</div>:null}
            </section>)}
            {!pageGroups.length?<div className="pdf-workbench-empty"><strong>No extracted content matches this view</strong><span>Clear the search or change the page/content filters.</span></div>:null}
          </div></div></>:<div className="pdf-workbench-empty"><strong>Select or upload a PDF</strong><span>Text will be displayed in source-page order inside {currentUser.workspaceName}.</span></div>}</section></div>
        </>:<PdfUtilitiesWorkbench key={workspaceMode} category={workspaceMode} currentUser={currentUser}/>}
      </section>
    </main>
    {pendingUpload?<div className="modal-backdrop"><section className="pdf-policy-modal" role="dialog" aria-modal="true" aria-labelledby="sensitive-title"><p className="eyebrow">SENSITIVE DOCUMENT DETECTED</p><h2 id="sensitive-title">Confirm extraction and storage</h2><p>This file appears to contain a government ID or personal identifier. Source-content editing is disabled, identifiers stay masked by default, and only extracted tables can be corrected or exported.</p><ul>{pendingUpload.findings.map(item=><li key={item.kind}><strong>{item.kind}</strong> - {item.reason}</li>)}</ul><label className="pdf-retention-choice"><input type="checkbox" checked={retainSource} onChange={event=>setRetainSource(event.target.checked)}/><span><strong>Retain source PDF</strong><small>Store it in workspace-isolated object storage for future comparison.</small></span></label><div className="modal-actions"><button className="secondary" onClick={()=>{setPendingUpload(null);clearSource()}}>Cancel</button><button className="primary" disabled={busy==="sensitive-save"} onClick={confirmSensitiveUpload}>{busy==="sensitive-save"?"Saving securely…":"Confirm and extract"}</button></div></section></div>:null}
    {notice?<div className="toast"><span>{notice}</span></div>:null}
  </div>;
}
