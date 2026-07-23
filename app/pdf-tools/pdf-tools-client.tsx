"use client";

import Link from "next/link";
import Image from "next/image";
import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { buildGeneralPdfWorkbook } from "../general-excel-export";
import { extractGeneralPdf, GeneralPdfTable } from "../general-pdf-extractor";
import { loadPdfEditorPages, PdfEditorPage, saveEditedPdf } from "../pdf-editor";

type PdfDocument={
  id:string;name:string;sourceFileName:string;fingerprint:string;pages:number;nativePages:number;scannedPages:number;
  status:"Ready"|"Needs review"|"Failed";tables:GeneralPdfTable[];warnings:string[];createdAt:string;updatedAt:string;
};
type CurrentUser={name:string;email:string;role:"admin"|"operator"|"reviewer"|"manager";workspaceName:string};

function download(bytes:Uint8Array,fileName:string,type:string){
  const data=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer,url=URL.createObjectURL(new Blob([data],{type}));
  const anchor=document.createElement("a");anchor.href=url;anchor.download=fileName;anchor.click();URL.revokeObjectURL(url);
}
async function fingerprint(file:File,bytes:Uint8Array){
  const buffer=bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer,digest=await crypto.subtle.digest("SHA-256",buffer);
  return Array.from(new Uint8Array(digest)).map(value=>value.toString(16).padStart(2,"0")).join("");
}
const initials=(value:string)=>value.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase();

export default function PdfToolsClient({currentUser}:{currentUser:CurrentUser}){
  const [mode,setMode]=useState<"extract"|"edit">("extract"),[documents,setDocuments]=useState<PdfDocument[]>([]),[active,setActive]=useState<PdfDocument|null>(null);
  const [tableIndex,setTableIndex]=useState(0),[busy,setBusy]=useState(""),[notice,setNotice]=useState(""),[error,setError]=useState("");
  const [editorBytes,setEditorBytes]=useState<Uint8Array|null>(null),[editorName,setEditorName]=useState(""),[editorPages,setEditorPages]=useState<PdfEditorPage[]>([]);
  const extractInput=useRef<HTMLInputElement>(null),editorInput=useRef<HTMLInputElement>(null);
  const table=active?.tables[tableIndex]||null,totalRows=useMemo(()=>active?.tables.reduce((sum,item)=>sum+item.rows.length,0)||0,[active]);

  useEffect(()=>{fetch("/api/pdf-documents",{cache:"no-store"}).then(async response=>({response,payload:await response.json()})).then(({response,payload})=>{if(!response.ok)throw new Error(payload.error||"Could not load PDF documents");setDocuments(payload.documents||[]);}).catch(reason=>setError(reason instanceof Error?reason.message:"Could not load PDF documents"));},[]);
  function flash(message:string){setNotice(message);window.setTimeout(()=>setNotice(""),2800);}
  function replaceDocument(document:PdfDocument){setDocuments(current=>current.map(item=>item.id===document.id?document:item));setActive(document);}
  async function uploadForExtraction(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0];event.target.value="";if(!file)return;
    if(file.size>50*1024*1024){setError("PDFs must be 50 MB or smaller");return;}
    setBusy("extract");setError("");
    try{
      const bytes=new Uint8Array(await file.arrayBuffer()),hash=await fingerprint(file,bytes),result=await extractGeneralPdf(bytes.slice());
      const body={id:`pdf-${Date.now()}-${hash.slice(0,8)}`,name:file.name.replace(/\.pdf$/i,""),sourceFileName:file.name,fingerprint:hash,...result,status:result.tables.length?(result.scannedPages?"Needs review":"Ready"):"Failed"};
      const response=await fetch("/api/pdf-documents",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}),payload=await response.json();
      if(!response.ok)throw new Error(payload.error||"Could not save extracted PDF");
      setDocuments(current=>[payload.document,...current]);setActive(payload.document);setTableIndex(0);flash(`${result.tables.length} worksheet${result.tables.length===1?"":"s"} prepared`);
    }catch(reason){setError(reason instanceof Error?reason.message:"PDF extraction failed");}finally{setBusy("");}
  }
  function updateTable(next:GeneralPdfTable){
    if(!active)return;const tables=active.tables.map((item,index)=>index===tableIndex?next:item);replaceDocument({...active,tables});
  }
  function updateCell(row:number,column:number,value:string){
    if(!table)return;const rows=table.rows.map((item,index)=>index===row?item.map((cell,cellIndex)=>cellIndex===column?value:cell):item);updateTable({...table,rows});
  }
  async function saveExtraction(){
    if(!active)return;setBusy("save");setError("");
    try{
      const response=await fetch("/api/pdf-documents",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({id:active.id,name:active.name,tables:active.tables,status:"Ready"})}),payload=await response.json();
      if(!response.ok)throw new Error(payload.error||"Could not save PDF extraction");replaceDocument(payload.document);flash("PDF extraction saved");
    }catch(reason){setError(reason instanceof Error?reason.message:"Could not save PDF extraction");}finally{setBusy("");}
  }
  function exportExcel(){
    if(!active)return;const bytes=buildGeneralPdfWorkbook(active.name,active.tables);download(bytes,`${active.name.replace(/[^a-z0-9 ._-]/gi,"_")}_tables.xlsx`,"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");flash("Excel workbook downloaded");
  }
  async function deleteDocument(){
    if(!active)return;const response=await fetch("/api/pdf-documents",{method:"DELETE",headers:{"content-type":"application/json"},body:JSON.stringify({ids:[active.id]})});
    if(!response.ok){setError("Could not delete the PDF extraction");return;}setDocuments(current=>current.filter(item=>item.id!==active.id));setActive(null);flash("Saved extraction deleted");
  }
  async function uploadForEditor(event:ChangeEvent<HTMLInputElement>){
    const file=event.target.files?.[0];event.target.value="";if(!file)return;
    if(file.size>50*1024*1024){setError("PDFs must be 50 MB or smaller");return;}
    setBusy("editor");setError("");
    try{const bytes=new Uint8Array(await file.arrayBuffer()),pages=await loadPdfEditorPages(bytes.slice());setEditorBytes(bytes);setEditorName(file.name);setEditorPages(pages);}
    catch(reason){setError(reason instanceof Error?reason.message:"The PDF editor could not open this file");}finally{setBusy("");}
  }
  function movePage(index:number,direction:-1|1){const target=index+direction;if(target<0||target>=editorPages.length)return;setEditorPages(current=>{const next=[...current],[page]=next.splice(index,1);next.splice(target,0,page);return next;});}
  function rotatePage(index:number,direction:-90|90){setEditorPages(current=>current.map((page,pageIndex)=>pageIndex===index?{...page,rotation:(page.rotation+direction+360)%360}:page));}
  async function downloadEditedPdf(){
    if(!editorBytes||!editorPages.length)return;setBusy("download");setError("");
    try{const bytes=await saveEditedPdf(editorBytes.slice(),editorPages);download(bytes,editorName.replace(/\.pdf$/i,"_edited.pdf"),"application/pdf");flash("Edited PDF downloaded");}
    catch(reason){setError(reason instanceof Error?reason.message:"Could not create the edited PDF");}finally{setBusy("");}
  }

  return <div className="app-shell pdf-tools-shell">
    <aside className="sidebar"><div className="brand"><span className="brand-mark">LL</span><span>LedgerLift</span></div><nav aria-label="PDF tools navigation"><Link className="nav-item" href="/">Bank statements</Link><button className={`nav-item ${mode==="extract"?"active":""}`} onClick={()=>setMode("extract")}>Extract to Excel</button><button className={`nav-item ${mode==="edit"?"active":""}`} onClick={()=>setMode("edit")}>PDF Editor V1</button><Link className="nav-item" href="/settings">Settings</Link>{currentUser.role==="admin"?<Link className="nav-item" href="/admin">Admin</Link>:null}</nav><div className="sidebar-note"><div><strong>Separate PDF workflow</strong><span>General documents never replace bank-statement normalization or review.</span></div></div><div className="firm-switch"><span className="avatar">{initials(currentUser.workspaceName)}</span><span><strong>{currentUser.workspaceName}</strong><small>{currentUser.role} workspace</small></span></div></aside>
    <main className="main"><header className="topbar"><div className="crumb">Workspace / <strong>PDF tools</strong></div><div className="top-actions"><span className="user-email">{currentUser.email}</span><span className="avatar light">{initials(currentUser.name)}</span></div></header>
      <section className="content pdf-tools-content"><div className="page-heading pdf-tools-heading"><div><p className="eyebrow">GENERAL PDF WORKBENCH</p><h1>{mode==="extract"?"PDF to Excel":"PDF Editor V1"}</h1><p>{mode==="extract"?"Extract tables or ordered text into editable Excel worksheets.":"Reorder, rotate, or remove pages and download a new PDF."}</p></div><div className="pdf-mode-switch"><button className={mode==="extract"?"active":""} onClick={()=>setMode("extract")}>Extract</button><button className={mode==="edit"?"active":""} onClick={()=>setMode("edit")}>Edit PDF</button></div></div>
      {error?<div className="settings-alert error" role="alert">{error}<button onClick={()=>setError("")} aria-label="Dismiss error">×</button></div>:null}
      {mode==="extract"?<div className="pdf-extract-layout"><section className="pdf-document-list"><button className="pdf-upload-row" onClick={()=>extractInput.current?.click()} disabled={!!busy}><input ref={extractInput} type="file" accept="application/pdf,.pdf" hidden onChange={uploadForExtraction}/><strong>{busy==="extract"?"Extracting document…":"Upload a general PDF"}</strong><span>Tables are detected first; other pages become ordered text worksheets.</span></button><div className="pdf-list-head"><strong>Saved extractions</strong><span>{documents.length}</span></div>{documents.map(document=><button className={active?.id===document.id?"active":""} key={document.id} onClick={()=>{setActive(document);setTableIndex(0)}}><strong>{document.name}</strong><span>{document.tables.length} sheets · {document.pages} pages · {document.status}</span></button>)}{!documents.length?<p className="pdf-empty-copy">No general PDF extractions in this workspace.</p>:null}</section>
        <section className="pdf-table-workbench">{active?<><div className="pdf-workbench-head"><div><input aria-label="Document name" value={active.name} onChange={event=>replaceDocument({...active,name:event.target.value})}/><span>{totalRows.toLocaleString("en-IN")} rows across {active.tables.length} worksheets</span></div><div><button className="secondary" onClick={deleteDocument}>Delete</button><button className="secondary" disabled={busy==="save"} onClick={saveExtraction}>{busy==="save"?"Saving…":"Save"}</button><button className="primary" onClick={exportExcel}>Export Excel</button></div></div>{active.warnings.length?<div className="warning-strip"><span>{active.warnings.slice(0,3).join(" · ")}</span></div>:null}<div className="pdf-table-tabs">{active.tables.map((item,index)=><button className={tableIndex===index?"active":""} key={item.id} onClick={()=>setTableIndex(index)}>{item.title}</button>)}</div>{table?<><div className="pdf-table-title"><input aria-label="Worksheet title" value={table.title} onChange={event=>updateTable({...table,title:event.target.value})}/><span>{table.confidence}% structure confidence</span></div><div className="pdf-grid-scroll"><table className="pdf-data-grid"><thead><tr><th>#</th>{table.columns.map((column,index)=><th key={index}><input aria-label={`Column ${index+1} name`} value={column} onChange={event=>updateTable({...table,columns:table.columns.map((value,columnIndex)=>columnIndex===index?event.target.value:value)})}/></th>)}<th/></tr></thead><tbody>{table.rows.map((row,rowIndex)=><tr key={rowIndex}><td>{rowIndex+1}</td>{table.columns.map((_,columnIndex)=><td key={columnIndex}><input aria-label={`Row ${rowIndex+1}, column ${columnIndex+1}`} value={row[columnIndex]||""} onChange={event=>updateCell(rowIndex,columnIndex,event.target.value)}/></td>)}<td><button aria-label={`Delete row ${rowIndex+1}`} title="Delete row" onClick={()=>updateTable({...table,rows:table.rows.filter((_,index)=>index!==rowIndex)})}>×</button></td></tr>)}</tbody></table></div><button className="pdf-add-row" onClick={()=>updateTable({...table,rows:[...table.rows,table.columns.map(()=>"")]})}>+ Add row</button></>:null}</>:<div className="pdf-workbench-empty"><strong>Select or upload a PDF</strong><span>Its extracted tables and text will remain isolated to {currentUser.workspaceName}.</span></div>}</section></div>:
        <section className="pdf-editor-workbench"><div className="pdf-editor-toolbar"><input ref={editorInput} type="file" accept="application/pdf,.pdf" hidden onChange={uploadForEditor}/><button className="secondary" onClick={()=>editorInput.current?.click()} disabled={!!busy}>{busy==="editor"?"Opening PDF…":editorPages.length?"Choose another PDF":"Choose PDF"}</button><div><strong>{editorName||"No PDF selected"}</strong>{editorPages.length?<span>{editorPages.length} pages · Original stays unchanged</span>:null}</div><div className="spacer"/><button className="primary" disabled={!editorPages.length||!!busy} onClick={downloadEditedPdf}>{busy==="download"?"Building PDF…":"Download edited PDF"}</button></div>{editorPages.length?<div className="pdf-page-grid">{editorPages.map((page,index)=><article className="pdf-page-card" key={page.id}><div className="pdf-thumbnail"><Image unoptimized width={220} height={280} src={page.thumbnail} alt={`Original PDF page ${page.pageNumber}`} style={{transform:`rotate(${page.rotation}deg)`}}/></div><div className="pdf-page-meta"><strong>Page {index+1}</strong><span>Source page {page.pageNumber} · {page.rotation}°</span></div><div className="pdf-page-actions"><button aria-label={`Move page ${index+1} earlier`} title="Move earlier" disabled={index===0} onClick={()=>movePage(index,-1)}>←</button><button aria-label={`Move page ${index+1} later`} title="Move later" disabled={index===editorPages.length-1} onClick={()=>movePage(index,1)}>→</button><button aria-label={`Rotate page ${index+1} left`} title="Rotate left" onClick={()=>rotatePage(index,-90)}>↶</button><button aria-label={`Rotate page ${index+1} right`} title="Rotate right" onClick={()=>rotatePage(index,90)}>↷</button><button aria-label={`Delete page ${index+1}`} title="Delete page" disabled={editorPages.length===1} onClick={()=>setEditorPages(current=>current.filter((_,pageIndex)=>pageIndex!==index))}>×</button></div></article>)}</div>:<div className="pdf-editor-empty"><strong>Choose a PDF to organize its pages</strong><span>Page edits happen in this browser. The source PDF is not uploaded or overwritten.</span></div>}</section>}
      </section>
    </main>{notice?<div className="toast">{notice}</div>:null}
  </div>;
}
