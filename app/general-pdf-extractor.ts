export type GeneralPdfTable={
  id:string;
  page:number;
  title:string;
  columns:string[];
  rows:string[][];
  confidence:number;
};
export type GeneralPdfExtraction={
  pages:number;
  nativePages:number;
  scannedPages:number;
  tables:GeneralPdfTable[];
  warnings:string[];
};

type PdfChunk={str:string;transform:number[];width?:number};
type TextChunk={text:string;x:number;y:number;width:number};
type TextLine={y:number;items:TextChunk[];text:string};

const clean=(value:string)=>value.replace(/\s+/g," ").trim();

function groupLines(chunks:TextChunk[]){
  const lines:TextLine[]=[];
  for(const chunk of [...chunks].sort((a,b)=>b.y-a.y||a.x-b.x)){
    let line=lines.find(item=>Math.abs(item.y-chunk.y)<=2.5);
    if(!line){line={y:chunk.y,items:[],text:""};lines.push(line);}
    line.items.push(chunk);
  }
  return lines.sort((a,b)=>b.y-a.y).map(line=>{
    line.items.sort((a,b)=>a.x-b.x);
    line.text=clean(line.items.map(item=>item.text).join(" "));
    return line;
  });
}

function cellsForLine(line:TextLine){
  const cells:string[]=[];let current="",right=0;
  for(const item of line.items){
    const gap=item.x-right;
    if(current&&gap>18){cells.push(clean(current));current="";}
    current=clean(`${current} ${item.text}`);
    right=Math.max(right,item.x+Math.max(item.width,item.text.length*3.5));
  }
  if(current)cells.push(clean(current));
  return cells.filter(Boolean);
}

function mostlyText(values:string[]){
  const populated=values.filter(Boolean);if(!populated.length)return false;
  return populated.filter(value=>!/^[-+₹$€£]?\s*\d[\d,]*(?:\.\d+)?%?$/.test(value)).length/populated.length>=.7;
}

function pageTables(lines:TextLine[],page:number){
  const groups:{line:TextLine;cells:string[]}[][]=[];let current:{line:TextLine;cells:string[]}[]=[];
  const flush=()=>{if(current.length>=2)groups.push(current);current=[];};
  for(const line of lines){
    const cells=cellsForLine(line);
    if(cells.length<2){flush();continue;}
    if(current.length&&current.at(-1)!.line.y-line.y>42)flush();
    current.push({line,cells});
  }
  flush();
  return groups.map((group,index)=>{
    const width=Math.min(50,Math.max(...group.map(row=>row.cells.length)));
    const normalized=group.map(row=>Array.from({length:width},(_,cell)=>row.cells[cell]||""));
    const first=normalized[0],second=normalized[1]||[];
    const hasHeader=mostlyText(first)&&(new Set(first.map(clean)).size===first.filter(Boolean).length||!mostlyText(second));
    const columns=hasHeader?first.map((value,column)=>value||`Column ${column+1}`):Array.from({length:width},(_,column)=>`Column ${column+1}`);
    const rows=(hasHeader?normalized.slice(1):normalized).filter(row=>row.some(Boolean));
    const consistency=group.filter(row=>Math.abs(row.cells.length-width)<=1).length/group.length;
    return {id:`page-${page}-table-${index+1}`,page,title:`Page ${page} · Table ${index+1}`,columns,rows,confidence:Math.round(72+consistency*24)} satisfies GeneralPdfTable;
  });
}

export function extractGeneralPdfPage(chunks:TextChunk[],page:number){
  const lines=groupLines(chunks),tables=pageTables(lines,page);
  if(tables.length)return {tables,warnings:[] as string[]};
  const textRows=lines.map(line=>[line.text]).filter(row=>row[0]);
  if(!textRows.length)return {tables:[] as GeneralPdfTable[],warnings:[`Page ${page}: no machine-readable text found`]};
  return {
    tables:[{id:`page-${page}-text`,page,title:`Page ${page} · Extracted text`,columns:["Text"],rows:textRows,confidence:68}],
    warnings:[`Page ${page}: no table grid detected; exported as ordered text`],
  };
}

export async function extractGeneralPdf(data:Uint8Array,password?:string):Promise<GeneralPdfExtraction>{
  const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
  if(typeof window!=="undefined"){
    const workerModule=await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc=workerModule.default;
  }
  const pdf=await pdfjs.getDocument({data,password}).promise;
  const tables:GeneralPdfTable[]=[],warnings:string[]=[];let nativePages=0,scannedPages=0;
  try{
    for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
      const page=await pdf.getPage(pageNo),content=await page.getTextContent();
      const chunks=(content.items as PdfChunk[]).filter(item=>item.str?.trim()).map(item=>({
        text:clean(item.str),x:item.transform[4],y:item.transform[5],width:item.width||0,
      }));
      if(chunks.length<2){scannedPages++;warnings.push(`Page ${pageNo}: scan-only page requires OCR`);continue;}
      nativePages++;
      const result=extractGeneralPdfPage(chunks,pageNo);tables.push(...result.tables);warnings.push(...result.warnings);
    }
    return {pages:pdf.numPages,nativePages,scannedPages,tables,warnings};
  }finally{await pdf.destroy();}
}
