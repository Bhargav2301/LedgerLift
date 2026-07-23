export type PdfEditorPage={id:string;sourceIndex:number;pageNumber:number;rotation:number;thumbnail:string};

export async function loadPdfEditorPages(data:Uint8Array):Promise<PdfEditorPage[]>{
  const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
  const workerModule=await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc=workerModule.default;
  const pdf=await pdfjs.getDocument({data}).promise;
  try{
    const pages:PdfEditorPage[]=[];
    for(let index=0;index<pdf.numPages;index++){
      const page=await pdf.getPage(index+1),base=page.getViewport({scale:1}),scale=Math.min(.34,220/base.width),viewport=page.getViewport({scale});
      const canvas=document.createElement("canvas");canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      const context=canvas.getContext("2d");if(!context)throw new Error("Canvas preview is unavailable");
      await page.render({canvas,canvasContext:context,viewport}).promise;
      pages.push({id:`page-${index+1}`,sourceIndex:index,pageNumber:index+1,rotation:0,thumbnail:canvas.toDataURL("image/jpeg",.82)});
    }
    return pages;
  }finally{await pdf.destroy();}
}

export async function saveEditedPdf(data:Uint8Array,pages:PdfEditorPage[]){
  const {PDFDocument,degrees}=await import("pdf-lib");
  const source=await PDFDocument.load(data),output=await PDFDocument.create();
  const copied=await output.copyPages(source,pages.map(page=>page.sourceIndex));
  copied.forEach((page,index)=>{
    const rotation=(page.getRotation().angle+pages[index].rotation)%360;
    page.setRotation(degrees(rotation<0?rotation+360:rotation));output.addPage(page);
  });
  if(!copied.length)throw new Error("Keep at least one page before downloading");
  return output.save();
}
