"use client";

import { strToU8, zipSync } from "fflate";
import { PDFDocument, degrees } from "pdf-lib";
import { buildGeneralTablesCsvArchive, buildGeneralTableCsv } from "./general-csv-export.ts";
import { buildGeneralPdfDocx } from "./general-docx-export.ts";
import { buildGeneralPdfWorkbook } from "./general-excel-export.ts";
import { hasInvoiceSections } from "./invoice-extractor.ts";
import { extractGeneralPdf } from "./general-pdf-extractor.ts";
import type { PdfEditorPage } from "./pdf-editor.ts";
import { saveEditedPdf } from "./pdf-editor.ts";
import type { OcrPageProcessor } from "./ocr-types.ts";
import { inspectPdfSecurity, protectPdfBytes, protectedPdfName, unlockPdfBytes, unlockedPdfName } from "./pdf-security.ts";
import { redactPdfBytes, type PdfRedactionBox, type PdfRedactionStyle } from "./pdf-redaction.ts";

export type PdfUtilityInput={name:string;type:string;bytes:Uint8Array};
export type PdfUtilityOutput={name:string;bytes:Uint8Array;mime:string;summary:string};
export type PdfUtilityOptions={
  outputName?:string;
  pageRanges?:string;
  imageFormat?:"png"|"jpg";
  rotation?:90|180|270;
  pages?:PdfEditorPage[];
  ocrPage?:OcrPageProcessor;
  password?:string;
  redactions?:PdfRedactionBox[];
  redactionStyle?:PdfRedactionStyle;
};

export const livePdfUtilityIds=new Set([
  "pdf-word","pdf-excel","pdf-image","pdf-csv","pdf-text","image-pdf",
  "merge-pdf","split-pdf","compress-pdf","rotate-pdf","remove-pages","reorder-pdf",
  "protect-pdf","unlock-pdf","redact-pdf",
]);

const safeName=(value:string)=>value.replace(/\.[^.]+$/,"").replace(/[^a-z0-9._-]+/gi,"_").replace(/^_+|_+$/g,"")||"document";
const asBuffer=(bytes:Uint8Array)=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;

function expandPageToken(token:string,total:number){
  const normalized=token.trim().toLowerCase();if(!normalized)return [] as number[];
  const match=normalized.match(/^(\d+|end)(?:\s*-\s*(\d+|end))?$/);
  if(!match)throw new Error(`Invalid page range "${token.trim()}"`);
  const resolve=(value:string)=>value==="end"?total:Number(value);
  const start=resolve(match[1]),end=resolve(match[2]||match[1]);
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<1||start>total||end>total||start>end)throw new Error(`Page range "${token.trim()}" is outside 1-${total}`);
  return Array.from({length:end-start+1},(_,index)=>start+index);
}

export function parsePageGroups(value:string,total:number){
  const tokens=value.split(",").map(item=>item.trim()).filter(Boolean);
  if(!tokens.length)throw new Error("Enter at least one page or page range");
  return tokens.map(token=>expandPageToken(token,total));
}

async function copySelectedPages(source:PDFDocument,pageNumbers:number[]){
  const output=await PDFDocument.create(),indexes=pageNumbers.map(page=>page-1);
  const pages=await output.copyPages(source,indexes);pages.forEach(page=>output.addPage(page));
  return output.save({useObjectStreams:true});
}

async function mergePdfs(inputs:PdfUtilityInput[],outputName:string){
  if(inputs.length<2)throw new Error("Merge PDF requires at least two PDF files");
  const output=await PDFDocument.create();let pages=0;
  for(const input of inputs){
    const source=await PDFDocument.load(input.bytes,{ignoreEncryption:false});
    const copied=await output.copyPages(source,source.getPageIndices());copied.forEach(page=>output.addPage(page));pages+=copied.length;
  }
  return [{name:`${safeName(outputName||"merged_document")}.pdf`,bytes:await output.save({useObjectStreams:true}),mime:"application/pdf",summary:`${inputs.length} files · ${pages} pages`}];
}

async function splitPdf(input:PdfUtilityInput,ranges:string){
  const source=await PDFDocument.load(input.bytes,{ignoreEncryption:false}),groups=parsePageGroups(ranges,source.getPageCount());
  const outputs:PdfUtilityOutput[]=[];
  for(let index=0;index<groups.length;index++){
    const group=groups[index],bytes=await copySelectedPages(source,group);
    outputs.push({name:`${safeName(input.name)}_part_${index+1}_pages_${group[0]}-${group.at(-1)}.pdf`,bytes,mime:"application/pdf",summary:`${group.length} page${group.length===1?"":"s"}`});
  }
  return outputs;
}

async function removePages(input:PdfUtilityInput,ranges:string){
  const source=await PDFDocument.load(input.bytes,{ignoreEncryption:false}),total=source.getPageCount();
  const removed=new Set(parsePageGroups(ranges,total).flat()),kept=Array.from({length:total},(_,index)=>index+1).filter(page=>!removed.has(page));
  if(!kept.length)throw new Error("At least one page must remain");
  return [{name:`${safeName(input.name)}_pages_removed.pdf`,bytes:await copySelectedPages(source,kept),mime:"application/pdf",summary:`${removed.size} removed · ${kept.length} retained`}];
}

async function rotatePdf(input:PdfUtilityInput,rotation:90|180|270){
  const source=await PDFDocument.load(input.bytes,{ignoreEncryption:false});
  for(const page of source.getPages())page.setRotation(degrees((page.getRotation().angle+rotation)%360));
  return [{name:`${safeName(input.name)}_rotated_${rotation}.pdf`,bytes:await source.save({useObjectStreams:true}),mime:"application/pdf",summary:`${source.getPageCount()} pages · rotated ${rotation}°`}];
}

async function repackPdf(input:PdfUtilityInput){
  const source=await PDFDocument.load(input.bytes,{ignoreEncryption:false}),bytes=await source.save({useObjectStreams:true});
  const delta=input.bytes.length-bytes.length,percent=input.bytes.length?Math.round(delta/input.bytes.length*100):0;
  return [{name:`${safeName(input.name)}_repacked.pdf`,bytes,mime:"application/pdf",summary:`Lossless repack · ${percent>0?`${percent}% smaller`:"size preserved"}`}];
}

async function pdfToText(input:PdfUtilityInput,ocrPage?:OcrPageProcessor){
  const extraction=await extractGeneralPdf(input.bytes.slice(),undefined,{ocrPage});
  const pages=Array.from({length:extraction.pages},(_,offset)=>{
    const page=offset+1,sections=extraction.tables.filter(section=>(section.sourcePages?.[0]||section.page)===page);
    const content=sections.map(section=>section.kind==="table"?[section.columns,...section.rows].map(row=>row.join("\t")).join("\n"):section.text||section.rows.map(row=>row.join("\t")).join("\n")).filter(Boolean).join("\n\n");
    return `===== PAGE ${page} =====\n${content||"[No machine-readable text found]"}`;
  }).join("\n\n");
  return [{name:`${safeName(input.name)}.txt`,bytes:strToU8(`\uFEFF${pages}`),mime:"text/plain;charset=utf-8",summary:`${extraction.pages} pages · ${extraction.scannedPages} scan-only`}];
}

async function pdfToCsv(input:PdfUtilityInput,ocrPage?:OcrPageProcessor){
  const extraction=await extractGeneralPdf(input.bytes.slice(),undefined,{ocrPage}),tables=extraction.tables.filter(section=>section.kind==="table");
  if(!tables.length)throw new Error("No reliable tables were found. Use PDF to Text for narrative-only documents.");
  if(tables.length===1)return [{name:`${safeName(input.name)}_table.csv`,bytes:buildGeneralTableCsv(tables[0]),mime:"text/csv;charset=utf-8",summary:`1 table · ${tables[0].rows.length} rows`}];
  return [{name:`${safeName(input.name)}_tables.zip`,bytes:buildGeneralTablesCsvArchive(input.name,tables),mime:"application/zip",summary:`${tables.length} CSV tables`}];
}

async function pdfToWord(input:PdfUtilityInput,ocrPage?:OcrPageProcessor){
  const extraction=await extractGeneralPdf(input.bytes.slice(),undefined,{ocrPage}),bytes=buildGeneralPdfDocx(input.name,extraction.tables);
  return [{name:`${safeName(input.name)}_extracted.docx`,bytes,mime:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",summary:`Extraction transcript · ${extraction.pages} source pages`}];
}

async function pdfToImages(input:PdfUtilityInput,format:"png"|"jpg"){
  const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs"),workerModule=await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc=workerModule.default;
  const pdf=await pdfjs.getDocument({data:input.bytes.slice()}).promise,files:Record<string,Uint8Array>={};
  try{
    for(let index=1;index<=pdf.numPages;index++){
      const page=await pdf.getPage(index),viewport=page.getViewport({scale:1.5}),canvas=document.createElement("canvas");
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const context=canvas.getContext("2d");if(!context)throw new Error("Canvas rendering is unavailable");
      if(format==="jpg"){context.fillStyle="#fff";context.fillRect(0,0,canvas.width,canvas.height);}
      await page.render({canvas,canvasContext:context,viewport}).promise;
      const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error("Page image could not be encoded")),format==="jpg"?"image/jpeg":"image/png",.9));
      files[`${safeName(input.name)}_page_${String(index).padStart(3,"0")}.${format}`]=new Uint8Array(await blob.arrayBuffer());
    }
  }finally{await pdf.destroy();}
  const entries=Object.entries(files);
  if(entries.length===1)return [{name:entries[0][0],bytes:entries[0][1],mime:format==="jpg"?"image/jpeg":"image/png",summary:"1 rendered page"}];
  return [{name:`${safeName(input.name)}_${format}_pages.zip`,bytes:zipSync(files,{level:0}),mime:"application/zip",summary:`${entries.length} rendered pages`}];
}

async function imagesToPdf(inputs:PdfUtilityInput[],outputName:string){
  if(!inputs.length)throw new Error("Add at least one JPG or PNG image");
  const output=await PDFDocument.create();
  for(const input of inputs){
    const isPng=input.type==="image/png"||/\.png$/i.test(input.name);
    if(!isPng&&input.type!=="image/jpeg"&&!/\.jpe?g$/i.test(input.name))throw new Error(`${input.name} is not a supported JPG or PNG image`);
    const image=isPng?await output.embedPng(asBuffer(input.bytes)):await output.embedJpg(asBuffer(input.bytes));
    const page=output.addPage([image.width,image.height]);page.drawImage(image,{x:0,y:0,width:image.width,height:image.height});
  }
  return [{name:`${safeName(outputName||"images")}.pdf`,bytes:await output.save({useObjectStreams:true}),mime:"application/pdf",summary:`${inputs.length} image${inputs.length===1?"":"s"} · ${inputs.length} pages`}];
}

export async function pdfPageCount(input:PdfUtilityInput){
  if(!/pdf/i.test(input.type)&&!/\.pdf$/i.test(input.name))return 1;
  return (await inspectPdfSecurity(input.bytes)).pages;
}

export async function runPdfUtility(id:string,inputs:PdfUtilityInput[],options:PdfUtilityOptions={}):Promise<PdfUtilityOutput[]>{
  if(!livePdfUtilityIds.has(id))throw new Error("This utility is not live yet");
  const input=inputs[0];if(!input)throw new Error("Add the required file first");
  if(id==="merge-pdf")return mergePdfs(inputs,options.outputName||"merged_document");
  if(id==="image-pdf")return imagesToPdf(inputs,options.outputName||"images");
  if(!/pdf/i.test(input.type)&&!/\.pdf$/i.test(input.name))throw new Error("This utility requires a PDF file");
  if(id==="split-pdf")return splitPdf(input,options.pageRanges||"1-end");
  if(id==="remove-pages")return removePages(input,options.pageRanges||"");
  if(id==="rotate-pdf")return rotatePdf(input,options.rotation||90);
  if(id==="compress-pdf")return repackPdf(input);
  if(id==="protect-pdf"){
    const bytes=await protectPdfBytes(input.bytes.slice(),options.password||"");
    return [{name:protectedPdfName(input.name),bytes,mime:"application/pdf",summary:"AES-256 password protection · processed locally"}];
  }
  if(id==="unlock-pdf"){
    const bytes=await unlockPdfBytes(input.bytes.slice(),options.password||"");
    const pages=(await inspectPdfSecurity(bytes)).pages;
    return [{name:unlockedPdfName(input.name),bytes,mime:"application/pdf",summary:`Password removed · ${pages} page${pages===1?"":"s"}`}];
  }
  if(id==="redact-pdf"){
    const bytes=await redactPdfBytes(input.bytes.slice(),options.redactions||[],options.redactionStyle||"black");
    return [{name:`${safeName(input.name)}_redacted.pdf`,bytes,mime:"application/pdf",summary:`${options.redactions?.length||0} permanent redaction area${options.redactions?.length===1?"":"s"} · flattened output`}];
  }
  if(id==="reorder-pdf"){
    if(!options.pages?.length)throw new Error("Load and arrange at least one source page");
    return [{name:`${safeName(input.name)}_reordered.pdf`,bytes:await saveEditedPdf(input.bytes.slice(),options.pages),mime:"application/pdf",summary:`${options.pages.length} pages · arranged order`}];
  }
  if(id==="pdf-text")return pdfToText(input,options.ocrPage);
  if(id==="pdf-excel"){
    const extraction=await extractGeneralPdf(input.bytes.slice(),undefined,{ocrPage:options.ocrPage});
    const documentKind=hasInvoiceSections(extraction.tables)?"invoice":extraction.tables.some(section=>section.fallbackReason?.includes("Mirrored financial statement columns"))?"financial statement":"document";
    return [{name:`${safeName(input.name)}.xlsx`,bytes:buildGeneralPdfWorkbook(safeName(input.name),extraction.tables),mime:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",summary:`${extraction.tables.length} structured ${documentKind} section${extraction.tables.length===1?"":"s"} · ${extraction.ocrPages?"OCR-assisted":"native text"}`}];
  }
  if(id==="pdf-csv")return pdfToCsv(input,options.ocrPage);
  if(id==="pdf-word")return pdfToWord(input,options.ocrPage);
  if(id==="pdf-image")return pdfToImages(input,options.imageFormat||"png");
  throw new Error("This utility is not live yet");
}
