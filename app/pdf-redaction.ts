"use client";

import { PDFDocument } from "pdf-lib";

export type PdfRedactionPage={pageNumber:number;width:number;height:number;preview:string};
export type PdfRedactionBox={pageNumber:number;x:number;y:number;width:number;height:number};
export type PdfRedactionStyle="black"|"white";

const clamp=(value:number)=>Math.max(0,Math.min(1,value));

export function normalizeRedactionBox(box:PdfRedactionBox):PdfRedactionBox{
  const left=clamp(Math.min(box.x,box.x+box.width)),top=clamp(Math.min(box.y,box.y+box.height));
  const right=clamp(Math.max(box.x,box.x+box.width)),bottom=clamp(Math.max(box.y,box.y+box.height));
  return {...box,x:left,y:top,width:right-left,height:bottom-top};
}

async function canvasPng(canvas:HTMLCanvasElement){
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error("PDF page preview could not be encoded")),"image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

export async function loadPdfRedactionPages(data:Uint8Array):Promise<PdfRedactionPage[]>{
  const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs"),workerModule=await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc=workerModule.default;
  const pdf=await pdfjs.getDocument({data:data.slice()}).promise,pages:PdfRedactionPage[]=[];
  try{
    for(let pageNumber=1;pageNumber<=pdf.numPages;pageNumber++){
      const page=await pdf.getPage(pageNumber),base=page.getViewport({scale:1}),scale=Math.min(1.25,720/base.width),viewport=page.getViewport({scale});
      const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const context=canvas.getContext("2d");if(!context)throw new Error("Canvas preview is unavailable");
      await page.render({canvas,canvasContext:context,viewport}).promise;
      pages.push({pageNumber,width:base.width,height:base.height,preview:canvas.toDataURL("image/jpeg",.84)});
    }
  }finally{await pdf.destroy();}
  return pages;
}

export async function redactPdfBytes(data:Uint8Array,sourceBoxes:PdfRedactionBox[],style:PdfRedactionStyle="black"){
  const boxes=sourceBoxes.map(normalizeRedactionBox).filter(box=>box.width>=.003&&box.height>=.003);
  if(!boxes.length)throw new Error("Draw at least one redaction area before creating the PDF");
  const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs"),workerModule=await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc=workerModule.default;
  const source=await pdfjs.getDocument({data:data.slice()}).promise,output=await PDFDocument.create();
  try{
    for(let pageNumber=1;pageNumber<=source.numPages;pageNumber++){
      const page=await source.getPage(pageNumber),base=page.getViewport({scale:1});
      const scale=Math.min(2.4,2800/Math.max(base.width,base.height)),viewport=page.getViewport({scale});
      const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const context=canvas.getContext("2d",{alpha:false});if(!context)throw new Error("Canvas rendering is unavailable");
      context.fillStyle="#fff";context.fillRect(0,0,canvas.width,canvas.height);
      await page.render({canvas,canvasContext:context,viewport}).promise;
      context.fillStyle=style==="white"?"#fff":"#000";
      for(const box of boxes.filter(item=>item.pageNumber===pageNumber)){
        const padding=Math.max(2,Math.round(scale));
        context.fillRect(box.x*canvas.width-padding,box.y*canvas.height-padding,box.width*canvas.width+padding*2,box.height*canvas.height+padding*2);
      }
      const image=await output.embedPng(await canvasPng(canvas)),outputPage=output.addPage([base.width,base.height]);
      outputPage.drawImage(image,{x:0,y:0,width:base.width,height:base.height});
      canvas.width=1;canvas.height=1;
    }
  }finally{await source.destroy();}
  output.setTitle("Redacted copy");output.setAuthor("LedgerLift");output.setSubject("Flattened PDF with selected content permanently removed");
  return output.save({useObjectStreams:true});
}
