import {
  normalizeOcrPageCoordinates,
  type OcrPageProcessor,
} from "./ocr-types.ts";
import { invoiceSections } from "./invoice-extractor.ts";

export type GeneralPdfSectionKind="table"|"text";
export type InvoiceSectionRole="header"|"items"|"totals"|"notes";
export type GeneralPdfFormulaColumn={id:string;columnIndex:number;formula:string};
export type GeneralPdfTable={
  id:string;
  page:number;
  sourcePages?:number[];
  kind?:GeneralPdfSectionKind;
  title:string;
  columns:string[];
  rows:string[][];
  text?:string;
  confidence:number;
  cellConfidence?:number;
  structureConfidence?:number;
  reviewRequired?:boolean;
  fallbackReason?:string;
  formulaColumns?:GeneralPdfFormulaColumn[];
  inferredHeaders?:boolean;
  invoiceRole?:InvoiceSectionRole;
};
export type GeneralPdfExtraction={
  pages:number;
  nativePages:number;
  scannedPages:number;
  ocrPages:number;
  ocrEngine:string|null;
  tables:GeneralPdfTable[];
  warnings:string[];
};

type PdfChunk={str:string;transform:number[];width?:number;height?:number};
type TextChunk={text:string;x:number;y:number;width:number;height?:number};
type TextLine={y:number;items:TextChunk[];text:string};
type SpatialLedgerLayout={
  numericRights:number[];
  splitX:number;
  statementTitle:string;
  leftLabel:string;
  rightLabel:string;
};
type MirroredFinancialHeader={
  statementTitle:string;
  leftLabel:string;
  rightLabel:string;
};
type ExtractionOptions={ocrPage?:OcrPageProcessor};

const clean=(value:string)=>value.replace(/\s+/g," ").trim();
const normalizedColumns=(columns:string[])=>columns.map(value=>clean(value).toLowerCase().replace(/[^a-z0-9]+/g," "));
const headerTerms=new Set([
  "account","action","amount","balance","branch","category","change","cheque","course","credit","dashboard","date",
  "debit","deposit","description","details","diagnosis","field","finding","formula","implication","instructions",
  "item","metric","n","name","notes","particulars","price","quantity","quiz","rate","recommended","reference",
  "remarks","section","sheet","status","transaction","type","value","withdrawal",
]);
const repairableWrappedWords=new Set([
  "administrator","administrators","assignment","assignments","attempt","attempts","completion","completions",
  "description","descriptions","information","intervention","interventions","maintanance","maintenance","management",
  "miscellaneous","miscelleneous","particulars","pharmaceuticals","processing","professional","recommendation","recommendations",
  "reference","remuneration","transaction","transactions","withdrawal","withdrawals",
]);

export function normalizeGeneralPdfSections(value:GeneralPdfTable[]){
  return value.map((section,index)=>{
    const kind:GeneralPdfSectionKind=section.kind||(section.columns.length===1&&/^text$/i.test(section.columns[0]||"")?"text":"table");
    const sourcePages=section.sourcePages?.length?[...new Set(section.sourcePages)].sort((a,b)=>a-b):[section.page||index+1];
    const text=kind==="text"?(section.text||section.rows.map(row=>row[0]||"").join("\n")):undefined;
    return {
      ...section,
      id:section.id||`section-${index+1}`,
      page:sourcePages[0]||section.page||index+1,
      sourcePages,
      kind,
      title:section.title||`Page ${sourcePages[0]||index+1}`,
      columns:kind==="text"?["Text"]:section.columns,
      rows:kind==="text"?(text?[[text]]:[]):section.rows,
      text,
      confidence:Number.isFinite(section.confidence)?Math.max(0,Math.min(100,Math.round(section.confidence))):0,
      cellConfidence:Number.isFinite(section.cellConfidence)?Math.max(0,Math.min(100,Math.round(section.cellConfidence!))):Math.max(0,Math.min(100,Math.round(section.confidence||0))),
      structureConfidence:Number.isFinite(section.structureConfidence)?Math.max(0,Math.min(100,Math.round(section.structureConfidence!))):Math.max(0,Math.min(100,Math.round(section.confidence||0))),
      reviewRequired:section.reviewRequired??(kind==="text"||section.confidence<75||(section.structureConfidence??section.confidence)<75),
      formulaColumns:kind==="table"?(section.formulaColumns||[]).filter(item=>Number.isInteger(item.columnIndex)&&item.columnIndex>=0&&item.columnIndex<section.columns.length&&typeof item.formula==="string"):[],
      inferredHeaders:Boolean(section.inferredHeaders||kind==="table"&&section.columns.some(value=>/^(?:column|inferred column) \d+$/i.test(value))),
    } satisfies GeneralPdfTable;
  });
}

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

function isAmountToken(value:string){
  const normalized=clean(value).replace(/\s+/g,"");
  return /^(?:\(-\))?[-+]?\d[\d,]*(?:\.\d*)?$/.test(normalized)
    &&(/[.,]/.test(normalized)||normalized.startsWith("(-)"));
}

function isAmountContinuation(value:string){
  return /^\d{1,2}$/.test(clean(value));
}

function clusteredPositions(values:number[],tolerance=9){
  const clusters:{x:number;count:number}[]=[];
  for(const value of [...values].sort((a,b)=>a-b)){
    const cluster=clusters.find(item=>Math.abs(item.x-value)<=tolerance);
    if(cluster){
      cluster.x=(cluster.x*cluster.count+value)/(cluster.count+1);
      cluster.count++;
    }else clusters.push({x:value,count:1});
  }
  return clusters;
}

function positionCombinations<T>(values:T[],size:number,start=0,prefix:T[]=[]):T[][]{
  if(prefix.length===size)return [prefix];
  const combinations:T[][]=[];
  for(let index=start;index<=values.length-(size-prefix.length);index++){
    combinations.push(...positionCombinations(values,size,index+1,[...prefix,values[index]]));
  }
  return combinations;
}

function mirroredFinancialHeader(chunks:TextChunk[]):MirroredFinancialHeader|null{
  const text=clean(chunks.map(item=>item.text).join(" "));
  if(!/\bprevious\s+year\b/i.test(text)||!/\bcurrent\s+year\b/i.test(text))return null;
  if(/\bliabilities\b/i.test(text)&&/\bassets\b/i.test(text)){
    return {statementTitle:"Balance Sheet",leftLabel:"Liabilities",rightLabel:"Assets"};
  }
  if((text.match(/\bparticulars\b/gi)||[]).length>=2){
    const statementTitle=/\btrading\s+account\b/i.test(text)
      ?"Trading Account and Profit & Loss"
      :/\bprofit\s+and\s+loss\b/i.test(text)?"Profit & Loss":"Financial Statement";
    return {statementTitle,leftLabel:"Debit particulars",rightLabel:"Credit particulars"};
  }
  return null;
}

function inferSpatialLedgerLayout(chunks:TextChunk[],header:MirroredFinancialHeader):SpatialLedgerLayout|null{
  const positions=chunks.filter(item=>isAmountToken(item.text)).map(item=>item.x+item.width);
  const clusters=clusteredPositions(positions).filter(item=>item.count>=2);
  if(clusters.length<6)return null;
  const candidates=positionCombinations(clusters,6).map(candidate=>{
    const sorted=[...candidate].sort((a,b)=>a.x-b.x);
    const offsets=[sorted[3].x-sorted[0].x,sorted[4].x-sorted[1].x,sorted[5].x-sorted[2].x];
    const average=offsets.reduce((sum,value)=>sum+value,0)/offsets.length;
    const mirrorPenalty=offsets.reduce((sum,value)=>sum+Math.abs(value-average),0);
    const support=sorted.reduce((sum,value)=>sum+value.count,0);
    return {sorted,score:mirrorPenalty-support*.25,average,mirrorPenalty};
  }).filter(candidate=>candidate.average>150&&candidate.mirrorPenalty<42).sort((a,b)=>a.score-b.score);
  const selected=candidates[0]?.sorted;
  if(!selected)return null;
  const numericRights=selected.map(item=>item.x);
  return {...header,numericRights,splitX:(numericRights[2]+numericRights[3])/2};
}

function inferSpatialLedgerLayouts(pages:TextChunk[][]){
  const layouts=Array<SpatialLedgerLayout|null>(pages.length).fill(null);
  const starts=pages.map((chunks,index)=>({index,header:mirroredFinancialHeader(chunks)}))
    .filter(item=>item.header) as {index:number;header:MirroredFinancialHeader}[];
  for(const [position,start] of starts.entries()){
    const end=starts[position+1]?.index??pages.length;
    const layout=inferSpatialLedgerLayout(pages.slice(start.index,end).flat(),start.header);
    if(!layout)continue;
    for(let index=start.index;index<end;index++)layouts[index]=layout;
  }
  return layouts;
}

function repeatedFinancialHeaderText(pages:TextChunk[][]){
  const appearances=new Map<string,Set<number>>();
  pages.forEach((chunks,pageIndex)=>{
    const maxY=Math.max(0,...chunks.map(item=>item.y)),threshold=maxY-200;
    for(const item of chunks){
      const key=clean(item.text).toLowerCase();
      if(item.y<threshold||key.length<3||isAmountToken(key))continue;
      if(!appearances.has(key))appearances.set(key,new Set());
      appearances.get(key)!.add(pageIndex);
    }
  });
  return new Set([...appearances].filter(([,pageIndexes])=>pageIndexes.size>=2).map(([key])=>key));
}

function splitEmbeddedColumns(value:string){
  const raw=value.trim();
  const delimiter=raw.includes("\t")?/\t+/:raw.includes("|")?/\s*\|\s*/:/\s{2,}/;
  const parts=raw.split(delimiter).map(clean).filter(Boolean);
  return parts.length>1?parts:[clean(raw)];
}

function cellsForLine(line:TextLine){
  const cells:string[]=[];let current="",right=0;
  for(const item of line.items){
    const embedded=splitEmbeddedColumns(item.text);
    if(embedded.length>1){
      if(current){cells.push(clean(current));current="";}
      cells.push(...embedded);
      right=Math.max(right,item.x+Math.max(item.width,item.text.length*3.5));
      continue;
    }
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

function headerTermCount(values:string[]){
  return values.reduce((count,value)=>{
    const words=clean(value).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return count+(words.some(word=>headerTerms.has(word))?1:0);
  },0);
}

function looksLikeHeader(values:string[],next:string[]=[]){
  const populated=values.filter(Boolean);
  if(populated.length<2||!mostlyText(values))return false;
  const keywordCount=headerTermCount(values);
  if(keywordCount>=Math.max(1,Math.ceil(populated.length*.34)))return true;
  return Boolean(next.length&&!mostlyText(next)&&populated.every(value=>value.length<=48));
}

function repairWrappedValue(value:string){
  let repaired=clean(value).replace(/\b(\d{1,3}(?:,\d{3})*,\d{1,2})\s+(\d{1,2})\b/g,"$1$2");
  repaired=repaired.replace(/\b(\d[\d,]*\.\d?)\s+(\d{1,2})\b/g,"$1$2");
  repaired=repaired
    .replace(/\bC\s+F\s*(\d+)\b/g,"CF$1")
    .replace(/\bW\s+S\s*(\d+)\b/g,"WS$1")
    .replace(/\bD\s+B\s*(\d+)\b/g,"DB$1");
  if(/^\d(?:\s+\d)+$/.test(repaired))repaired=repaired.replace(/\s+/g,"");
  let tokens=repaired.split(" "),changed=true;
  while(changed){
    changed=false;
    const next:string[]=[];
    for(let index=0;index<tokens.length;index++){
      const left=tokens[index],right=tokens[index+1];
      if(right&&/^[A-Za-z]+$/.test(left)&&/^[A-Za-z]+$/.test(right)&&repairableWrappedWords.has(`${left}${right}`.toLowerCase())){
        next.push(`${left}${right}`);index++;changed=true;
      }else next.push(left);
    }
    tokens=next;
  }
  return clean(tokens.join(" "));
}

function tableFromRows(rows:string[][],page:number,index:number,confidence:number,fallbackReason?:string){
  const width=Math.min(50,Math.max(...rows.map(row=>row.length)));
  const normalized=rows.map(row=>Array.from({length:width},(_,cell)=>row[cell]||""));
  const first=normalized[0],second=normalized[1]||[];
  const hasHeader=looksLikeHeader(first,second);
  const columns=hasHeader?first.map((value,column)=>value||`Column ${column+1}`):Array.from({length:width},(_,column)=>`Column ${column+1}`);
  return {
    id:`page-${page}-table-${index+1}`,
    page,
    sourcePages:[page],
    kind:"table" as const,
    title:`Page ${page} · Table ${index+1}`,
    columns,
    rows:(hasHeader?normalized.slice(1):normalized).filter(row=>row.some(Boolean)),
    confidence,
    cellConfidence:confidence,
    structureConfidence:confidence,
    reviewRequired:confidence<75,
    fallbackReason,
    inferredHeaders:!hasHeader,
  } satisfies GeneralPdfTable;
}

type TableLine={line:TextLine;cells:string[]};
type DetectedTable={table:GeneralPdfTable;lines:TextLine[];topY:number};

function physicalRowsFromHeaderAnchors(group:TableLine[]){
  const first=group[0]?.line;
  if(!first||first.items.length<2||first.items.length>12)return null;
  const header=first.items.map(item=>clean(item.text));
  if(!looksLikeHeader(header))return null;
  const anchors=first.items.map(item=>item.x);
  const rows=group.map(({line})=>{
    const cells=Array<string[]>(anchors.length).fill(null).map(()=>[]);
    for(const item of line.items){
      let target=0,distance=Number.POSITIVE_INFINITY;
      anchors.forEach((anchor,index)=>{
        const next=Math.abs(item.x-anchor);
        if(next<distance){distance=next;target=index;}
      });
      cells[target].push(item.text);
    }
    return cells.map(parts=>repairWrappedValue(parts.join(" ")));
  });
  return {anchors,rows};
}

function continuationThreshold(group:TableLine[]){
  const startsWithHeader=Boolean(group[0]&&looksLikeHeader(group[0].line.items.map(item=>item.text)));
  const start=startsWithHeader?2:1;
  const gaps=group.slice(start).map((item,index)=>group[start+index-1].line.y-item.line.y).filter(gap=>gap>2&&gap<=42).sort((a,b)=>a-b);
  if(gaps.length<3)return 0;
  const heights=group.flatMap(row=>row.line.items.map(item=>item.height||0)).filter(height=>height>0).sort((a,b)=>a-b);
  if(heights.length){
    const lineHeight=heights[Math.floor(heights.length/2)],threshold=lineHeight*1.55;
    return gaps.some(gap=>gap<=threshold)&&gaps.some(gap=>gap>threshold)?threshold:0;
  }
  let split=-1,bestDifference=0;
  for(let index=0;index<gaps.length-1;index++){
    const difference=gaps[index+1]-gaps[index];
    if(difference>bestDifference){bestDifference=difference;split=index;}
  }
  if(split<0||bestDifference<3||gaps[split+1]/Math.max(1,gaps[split])<1.25)return 0;
  return (gaps[split]+gaps[split+1])/2;
}

function reconstructAnchoredRows(group:TableLine[]){
  const anchored=physicalRowsFromHeaderAnchors(group);
  if(!anchored)return group.map(row=>row.cells);
  const threshold=continuationThreshold(group),logical:string[][]=[];
  for(let index=0;index<anchored.rows.length;index++){
    const row=anchored.rows[index],gap=index?group[index-1].line.y-group[index].line.y:Number.POSITIVE_INFINITY;
    if(index===0||!threshold||gap>threshold)logical.push([...row]);
    else{
      const previous=logical.at(-1)!;
      row.forEach((value,column)=>{
        if(value)previous[column]=repairWrappedValue(`${previous[column]||""} ${value}`);
      });
    }
  }
  return logical;
}

type SpatialSideRow={y:number;lastY:number;cells:string[]};

function closestSpatialColumn(item:TextChunk,anchors:number[]){
  const right=item.x+item.width;
  let target=-1,distance=Number.POSITIVE_INFINITY;
  anchors.forEach((anchor,index)=>{
    const next=Math.abs(right-anchor);
    if(next<distance){distance=next;target=index;}
  });
  return distance<=13?target:-1;
}

function mappedSpatialSide(line:TextLine,anchors:number[]){
  const cells=["","","",""],signs:string[]=[];
  const descriptionStart=anchors[0]+3,descriptionEnd=anchors[1]-5;
  for(const item of line.items){
    const value=clean(item.text);
    if(!value)continue;
    if(value==="(-)"){signs.push(value);continue;}
    if(isAmountToken(value)||isAmountContinuation(value)){
      const index=closestSpatialColumn(item,anchors);
      if(index>=0){
        const column=index===0?0:index===1?2:3;
        cells[column]=clean(`${cells[column]} ${value}`);
        continue;
      }
    }
    if(/[A-Za-z]/.test(value)&&item.x>=descriptionStart&&item.x<descriptionEnd){
      cells[1]=clean(`${cells[1]} ${value}`);
    }
  }
  if(signs.length){
    const firstAmount=[0,2,3].find(column=>cells[column]);
    if(firstAmount!==undefined)cells[firstAmount]=clean(`${signs.join(" ")} ${cells[firstAmount]}`);
  }
  return cells;
}

function appendSpatialAmount(previous:string,value:string){
  const left=clean(previous),right=clean(value);
  if(!left)return right;
  if(needsSpatialAmountContinuation(left)&&/^\d{1,2}(?:\.\d{1,2})?$/.test(right))return `${left}${right}`;
  return repairWrappedValue(`${left} ${right}`);
}

function needsSpatialAmountContinuation(value:string){
  const normalized=clean(value).replace(/^\(-\)\s*/,"").replace(/\s+/g,"");
  return /\.\d?$/.test(normalized)||/,\d{1,2}$/.test(normalized);
}

function spatialSideRows(lines:TextLine[],anchors:number[]){
  const rows:SpatialSideRow[]=[];
  for(const line of lines){
    const cells=mappedSpatialSide(line,anchors);
    const description=cells[1];
    if(!cells.some(Boolean))continue;
    if(!cells[0]&&!cells[2]&&!cells[3]&&/^(?:previous year|current year|liabilities|assets)$/i.test(description))continue;
    const previous=rows.at(-1),gap=previous?previous.lastY-line.y:Number.POSITIVE_INFINITY;
    const numericColumns=[0,2,3].filter(column=>cells[column]);
    const continuationOnly=numericColumns.length>0&&numericColumns.every(column=>/^\d{1,2}(?:\.\d{1,2})?$/.test(cells[column]));
    if(previous&&gap<=13&&continuationOnly&&numericColumns.every(column=>needsSpatialAmountContinuation(previous.cells[column]||""))){
      numericColumns.forEach(column=>{previous.cells[column]=appendSpatialAmount(previous.cells[column],cells[column]);});
      if(description)previous.cells[1]=repairWrappedValue(`${previous.cells[1]} ${description}`);
      previous.lastY=line.y;
      continue;
    }
    const hasAmount=numericColumns.length>0;
    const previousHasAmount=Boolean(previous&&[0,2,3].some(column=>previous.cells[column]));
    const explicitNewHeading=previousHasAmount&&/^(?:TO|BY)\b/i.test(description);
    if(!hasAmount&&previous&&gap<=15&&!explicitNewHeading){
      if(description)previous.cells[1]=repairWrappedValue(`${previous.cells[1]} ${description}`);
      previous.lastY=line.y;
      continue;
    }
    rows.push({y:line.y,lastY:line.y,cells:cells.map(repairWrappedValue)});
  }
  return rows;
}

function spatialLedgerTable(lines:TextLine[],page:number,layout:SpatialLedgerLayout):DetectedTable|null{
  const numericLines=lines.filter(line=>line.items.some(item=>isAmountToken(item.text)
    &&closestSpatialColumn(item,layout.numericRights)>=0));
  const numericCount=numericLines.reduce((count,line)=>count+line.items.filter(item=>isAmountToken(item.text)
    &&closestSpatialColumn(item,layout.numericRights)>=0).length,0);
  if(numericLines.length<2||numericCount<4)return null;
  const top=Math.max(...numericLines.map(line=>line.y))+48,bottom=Math.min(...numericLines.map(line=>line.y))-18;
  const candidates=lines.filter(line=>line.y<=top&&line.y>=bottom);
  const left=spatialSideRows(candidates,layout.numericRights.slice(0,3));
  const right=spatialSideRows(candidates,layout.numericRights.slice(3,6));
  if(!left.length&&!right.length)return null;
  const rows:string[][]=[];let leftIndex=0,rightIndex=0;
  while(leftIndex<left.length||rightIndex<right.length){
    const leftRow=left[leftIndex],rightRow=right[rightIndex];
    if(leftRow&&rightRow&&Math.abs(leftRow.y-rightRow.y)<=4){
      rows.push([...leftRow.cells,...rightRow.cells]);leftIndex++;rightIndex++;
    }else if(leftRow&&(!rightRow||leftRow.y>rightRow.y)){
      rows.push([...leftRow.cells,"","","",""]);leftIndex++;
    }else if(rightRow){
      rows.push(["","","","",...rightRow.cells]);rightIndex++;
    }
  }
  const usedLines=candidates.filter(line=>{
    const leftCells=mappedSpatialSide(line,layout.numericRights.slice(0,3));
    const rightCells=mappedSpatialSide(line,layout.numericRights.slice(3,6));
    return leftCells.some(Boolean)||rightCells.some(Boolean);
  });
  return {
    table:{
      id:`page-${page}-financial-statement`,page,sourcePages:[page],kind:"table",title:layout.statementTitle,
      columns:[
        `${layout.leftLabel} · Previous year`,layout.leftLabel,`${layout.leftLabel} · Current year`,`${layout.leftLabel} · Total`,
        `${layout.rightLabel} · Previous year`,layout.rightLabel,`${layout.rightLabel} · Current year`,`${layout.rightLabel} · Total`,
      ],
      rows:rows.filter(row=>row.some(Boolean)),
      confidence:92,cellConfidence:94,structureConfidence:92,reviewRequired:false,inferredHeaders:false,
      fallbackReason:"Mirrored financial statement columns reconstructed from page-family amount boundaries",
    },
    lines:usedLines,
    topY:usedLines[0]?.y||0,
  };
}

function pageTables(lines:TextLine[],page:number){
  const groups:TableLine[][]=[];let current:TableLine[]=[];
  const flush=()=>{
    if(current.filter(row=>row.cells.length>=2).length>=2)groups.push(current);
    current=[];
  };
  for(const line of lines){
    const cells=cellsForLine(line);
    const gap=current.length?current.at(-1)!.line.y-line.y:Number.POSITIVE_INFINITY;
    if(cells.length<2){
      const hasTableSeed=current.filter(row=>row.cells.length>=2).length>=2;
      const hasAnchoredHeader=Boolean(current.length&&looksLikeHeader(current[0].line.items.map(item=>item.text)));
      if((hasAnchoredHeader&&gap<=24||hasTableSeed&&gap<=18)&&line.items.length)current.push({line,cells});
      else flush();
      continue;
    }
    if(current.length&&gap>42){
      const headerAwaitingFirstRow=current.length===1&&looksLikeHeader(current[0].line.items.map(item=>item.text))&&gap<=96;
      if(!headerAwaitingFirstRow)flush();
    }
    current.push({line,cells});
  }
  flush();
  return groups.map((group,index)=>{
    const rows=reconstructAnchoredRows(group);
    const width=Math.min(50,Math.max(...rows.map(row=>row.length)));
    const consistency=rows.filter(row=>Math.abs(row.length-width)<=1).length/rows.length;
    const inferredFromEmbeddedSpacing=group.some(row=>row.line.items.length===1&&splitEmbeddedColumns(row.line.items[0].text).length>1);
    return {
      table:tableFromRows(
        rows,page,index,
        inferredFromEmbeddedSpacing?74:Math.round(72+consistency*24),
        inferredFromEmbeddedSpacing?"Columns inferred from repeated spacing or delimiters":undefined,
      ),
      lines:group.map(row=>row.line),
      topY:group[0]?.line.y||0,
    } satisfies DetectedTable;
  });
}

function secondaryStructure(lines:TextLine[],page:number){
  const delimiterRows=lines.map(line=>({line,row:splitEmbeddedColumns(line.items.length===1?line.items[0].text:line.text)})).filter(item=>item.row.length>1);
  if(delimiterRows.length>=2){
    const widths=new Map<number,number>();
    delimiterRows.forEach(({row})=>widths.set(row.length,(widths.get(row.length)||0)+1));
    const [width,count]=[...widths.entries()].sort((a,b)=>b[1]-a[1])[0]||[0,0];
    const consistent=delimiterRows.filter(({row})=>Math.abs(row.length-width)<=1);
    if(width>=2&&count>=2&&consistent.length/Math.max(1,delimiterRows.length)>=.6){
      return {
        table:tableFromRows(consistent.map(({row})=>row),page,0,74,"Columns inferred from repeated spacing or delimiters"),
        lines:consistent.map(({line})=>line),
        topY:consistent[0]?.line.y||0,
      } satisfies DetectedTable;
    }
  }
  const pairs:{row:string[];lines:TextLine[]}[]=[];let active:{row:string[];lines:TextLine[]}|null=null;
  for(const line of lines){
    const match=line.text.match(/^([^:]{2,80}):\s*(.*)$/);
    if(match){
      if(active)pairs.push(active);
      active={row:[clean(match[1]),clean(match[2])],lines:[line]};
    }else if(active){
      active.row[1]=repairWrappedValue(`${active.row[1]} ${line.text}`);
      active.lines.push(line);
    }
  }
  if(active)pairs.push(active);
  if(pairs.length>=3){
    const table=tableFromRows(
      [["Field","Value"],...pairs.map(({row})=>row)],page,0,84,
      "Key/value structure reconstructed from repeated labels and wrapped text",
    );
    table.reviewRequired=true;
    return {
      table,
      lines:pairs.flatMap(pair=>pair.lines),
      topY:pairs[0]?.lines[0]?.y||0,
    } satisfies DetectedTable;
  }
  return null;
}

function directKeyValueStructure(lines:TextLine[],page:number,index:number){
  const pairs:{lines:TextLine[];row:string[]}[]=[];
  for(const line of lines){
    const match=line.text.match(/^([^:]{2,80}):\s*(.+)$/);
    if(match&&/[A-Za-z]/.test(match[1])){
      pairs.push({lines:[line],row:[clean(match[1]),repairWrappedValue(match[2])]});
      continue;
    }
    const colon=line.items.find(item=>clean(item.text)===":");
    if(!colon)continue;
    const field=clean(line.items.filter(item=>item.x<colon.x).map(item=>item.text).join(" "));
    if(!/[A-Za-z]/.test(field))continue;
    const sameLine=clean(line.items.filter(item=>item.x>colon.x+2).map(item=>item.text).join(" "));
    const nearby=sameLine?null:lines.filter(candidate=>candidate!==line&&Math.abs(candidate.y-line.y)<=5)
      .map(candidate=>({candidate,value:clean(candidate.items.filter(item=>item.x>colon.x+2).map(item=>item.text).join(" "))}))
      .filter(item=>item.value).sort((a,b)=>Math.abs(a.candidate.y-line.y)-Math.abs(b.candidate.y-line.y))[0];
    const value=sameLine||nearby?.value||"";
    if(value)pairs.push({lines:nearby?[line,nearby.candidate]:[line],row:[field,repairWrappedValue(value)]});
  }
  if(pairs.length<3)return null;
  const table=tableFromRows(
    [["Field","Value"],...pairs.map(pair=>pair.row)],page,index,90,
    "Key/value fields reconstructed from repeated explicit labels",
  );
  table.title=`Page ${page} · Key/value details`;
  table.reviewRequired=false;
  return {table,lines:[...new Set(pairs.flatMap(pair=>pair.lines))],topY:pairs[0]?.lines[0]?.y||0} satisfies DetectedTable;
}

function textSectionsFromLines(lines:TextLine[],consumed:Set<TextLine>,page:number){
  const groups:TextLine[][]=[];let current:TextLine[]=[];
  const flush=()=>{if(current.some(line=>line.text))groups.push(current);current=[];};
  for(const line of lines){
    if(consumed.has(line))flush();
    else current.push(line);
  }
  flush();
  return groups.map((group,index)=>{
    const text=group.map(line=>line.text).filter(Boolean).join("\n");
    return {
      table:{
        id:`page-${page}-text-${index+1}`,page,sourcePages:[page],kind:"text" as const,title:`Page ${page} · Text ${index+1}`,
        columns:["Text"],rows:[[text]],text,confidence:96,cellConfidence:96,structureConfidence:92,reviewRequired:false,
      } satisfies GeneralPdfTable,
      lines:group,
      topY:group[0]?.y||0,
    };
  });
}

function compatibleTables(left:GeneralPdfTable,right:GeneralPdfTable){
  if(left.kind==="text"||right.kind==="text"||left.columns.length!==right.columns.length)return false;
  const a=normalizedColumns(left.columns),b=normalizedColumns(right.columns);
  const matches=a.filter((value,index)=>value===b[index]||/^column \d+$/.test(value)&&/^column \d+$/.test(b[index])).length;
  return matches/Math.max(1,a.length)>=.65;
}

export function mergeContinuousSections(value:GeneralPdfTable[]){
  const merged:GeneralPdfTable[]=[];
  for(const section of normalizeGeneralPdfSections(value)){
    const previous=merged.at(-1);
    if(previous&&compatibleTables(previous,section)){
      const sourcePages=[...new Set([...(previous.sourcePages||[previous.page]),...(section.sourcePages||[section.page])])].sort((a,b)=>a-b);
      const previousRowCount=previous.rows.length;
      const incoming=section.rows.map(row=>[...row]);
      if(incoming[0]&&!incoming[0][0]&&incoming[0].some(Boolean)&&previous.rows.length){
        const continuation=incoming.shift()!,last=previous.rows.at(-1)!;
        continuation.forEach((cell,index)=>{if(cell)last[index]=repairWrappedValue(`${last[index]||""} ${cell}`);});
      }
      const totalRows=previous.rows.length+incoming.length;
      previous.rows=[...previous.rows,...incoming];
      previous.sourcePages=sourcePages;
      previous.title=sourcePages.length>1?`Pages ${sourcePages[0]}–${sourcePages.at(-1)} · Continuous table`:previous.title;
      previous.confidence=Math.round((previous.confidence*previousRowCount+section.confidence*incoming.length)/Math.max(1,totalRows));
      previous.cellConfidence=Math.round(((previous.cellConfidence??previous.confidence)*previousRowCount+(section.cellConfidence??section.confidence)*incoming.length)/Math.max(1,totalRows));
      previous.structureConfidence=Math.min(previous.structureConfidence??previous.confidence,section.structureConfidence??section.confidence);
      previous.reviewRequired=previous.reviewRequired||section.reviewRequired;
      previous.fallbackReason=previous.fallbackReason||section.fallbackReason;
      previous.inferredHeaders=previous.inferredHeaders||section.inferredHeaders;
    }else merged.push({...section});
  }
  return merged;
}

function repairSpatialPageBoundaries(value:GeneralPdfTable[]){
  const sections=value.map(section=>({...section,rows:section.rows.map(row=>[...row])}));
  let previous:GeneralPdfTable|undefined;
  for(const section of sections){
    if(section.kind!=="table"||!section.fallbackReason?.includes("Mirrored financial statement columns")){
      continue;
    }
    if(previous&&previous.title===section.title){
      while(section.rows.length){
        const first=section.rows[0],populated=first.map((cell,index)=>({cell,index})).filter(item=>item.cell);
        if(populated.length!==1)break;
        const {cell,index}=populated[0];
        const prior=[...previous.rows].reverse().find(row=>row[index]);
        if(!prior)break;
        if((index===1||index===5)&&prior[index]){
          prior[index]=repairWrappedValue(`${prior[index]} ${cell}`);
          section.rows.shift();
          continue;
        }
        if([0,2,3,4,6,7].includes(index)&&/^\d{1,2}$/.test(cell)&&/\.\d?$/.test(prior[index]||"")){
          prior[index]=appendSpatialAmount(prior[index],cell);
          section.rows.shift();
          continue;
        }
        break;
      }
    }
    previous=section;
  }
  return sections;
}

export function flagStructuralFragments(value:GeneralPdfTable[]){
  const sections=normalizeGeneralPdfSections(value).map(section=>({...section}));
  const byPage=new Map<number,number[]>();
  sections.forEach((section,index)=>{
    if(section.kind!=="table"||section.rows.length>=5||section.columns.length<2||section.columns.length>6)return;
    for(const page of section.sourcePages||[section.page])byPage.set(page,[...(byPage.get(page)||[]),index]);
  });
  const warnings:string[]=[];
  for(const [page,indexes] of byPage){
    const unique=[...new Set(indexes)];
    if(unique.length<3)continue;
    warnings.push(`Page ${page}: ${unique.length} small tables may be fragments of one logical table`);
    for(const index of unique){
      const section=sections[index],reason=`Possible table fragment: ${unique.length} small tables were detected on source page ${page}; consider merging`;
      section.structureConfidence=Math.min(section.structureConfidence??section.confidence,64);
      section.reviewRequired=true;
      section.fallbackReason=[section.fallbackReason,reason].filter(Boolean).join(" · ");
    }
  }
  return {sections,warnings};
}

export function extractGeneralPdfPage(chunks:TextChunk[],page:number,spatialLayout?:SpatialLedgerLayout|null){
  const lines=groupLines(chunks);
  const spatialTable=spatialLayout?spatialLedgerTable(lines,page,spatialLayout):null;
  const detectedTables=spatialTable?[spatialTable]:pageTables(lines,page);
  if(detectedTables.length){
    const consumed=new Set(detectedTables.flatMap(item=>item.lines));
    const keyValues=directKeyValueStructure(lines.filter(line=>!consumed.has(line)),page,detectedTables.length);
    if(keyValues)keyValues.lines.forEach(line=>consumed.add(line));
    const sections=[...detectedTables,...(keyValues?[keyValues]:[]),...textSectionsFromLines(lines,consumed,page)].sort((a,b)=>b.topY-a.topY).map(item=>item.table);
    return {tables:sections,warnings:[] as string[]};
  }
  const inferred=secondaryStructure(lines,page);
  if(inferred){
    const consumed=new Set(inferred.lines);
    const sections=[inferred,...textSectionsFromLines(lines,consumed,page)].sort((a,b)=>b.topY-a.topY).map(item=>item.table);
    return {
    tables:sections,
    warnings:[`Page ${page}: table grid was unavailable; columns were inferred and should be reviewed`],
    };
  }
  const text=lines.map(line=>line.text).filter(Boolean).join("\n");
  if(!text)return {tables:[] as GeneralPdfTable[],warnings:[`Page ${page}: no machine-readable text found`]};
  return {
    tables:[{
      id:`page-${page}-text`,page,sourcePages:[page],kind:"text",title:`Page ${page} · Unstructured text`,
      columns:["Text"],rows:[[text]],text,confidence:76,cellConfidence:76,structureConfidence:40,reviewRequired:true,
      fallbackReason:"No reliable table or repeated column pattern was detected",
    } satisfies GeneralPdfTable],
    warnings:[`Page ${page}: unstructured text fallback requires review`],
  };
}

export async function extractGeneralPdf(data:Uint8Array,password?:string,options:ExtractionOptions={}):Promise<GeneralPdfExtraction>{
  const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
  if(typeof window!=="undefined"){
    const workerModule=await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc=workerModule.default;
  }
  const pdf=await pdfjs.getDocument({data,password}).promise;
  const tables:GeneralPdfTable[]=[],warnings:string[]=[];let nativePages=0,scannedPages=0,ocrPages=0,ocrEngine:string|null=null;
  try{
    const pageChunks:TextChunk[][]=[],ocrConfidence=new Map<number,number>(),blankPages=new Set<number>();
    for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
      const page=await pdf.getPage(pageNo),viewport=page.getViewport({scale:1}),content=await page.getTextContent();
      let chunks=(content.items as PdfChunk[]).filter(item=>item.str?.trim()).map(item=>({
        text:item.str.trim(),x:item.transform[4],y:item.transform[5],width:item.width||0,height:item.height||Math.abs(item.transform[3]||0),
      }));
      if(!chunks.length){
        const operators=await page.getOperatorList();
        const imageOperators=new Set([
          pdfjs.OPS.paintImageXObject,
          pdfjs.OPS.paintJpegXObject,
          pdfjs.OPS.paintInlineImageXObject,
          pdfjs.OPS.paintImageMaskXObject,
        ].filter(value=>Number.isFinite(value)));
        if(!operators.fnArray.some(value=>imageOperators.has(value))){
          blankPages.add(pageNo);
          warnings.push(`Page ${pageNo}: blank print page skipped`);
          pageChunks.push([]);
          continue;
        }
        scannedPages++;
        if(options.ocrPage)try{
          const ocr=await options.ocrPage(page,pageNo);
          const normalizedOcr=normalizeOcrPageCoordinates(ocr,viewport.width,viewport.height);
          chunks=normalizedOcr.chunks.map(item=>({text:item.text,x:item.x,y:item.y,width:item.width,height:item.height}));
          ocrPages++;ocrEngine=ocr.engine;ocrConfidence.set(pageNo,ocr.confidence);
          warnings.push(`Page ${pageNo}: OCR processed by ${ocr.engine} at ${Math.round(ocr.confidence)}% text confidence`);
          warnings.push(...ocr.warnings.map(value=>`Page ${pageNo}: ${value}`));
          if(!chunks.length)warnings.push(`Page ${pageNo}: OCR returned no usable text`);
        }catch(error){warnings.push(`Page ${pageNo}: OCR failed — ${error instanceof Error?error.message:String(error)}`);}
        else warnings.push(`Page ${pageNo}: scan-only page requires OCR`);
      }else nativePages++;
      pageChunks.push(chunks);
    }
    const spatialLayouts=inferSpatialLedgerLayouts(pageChunks);
    const repeatedHeaderText=spatialLayouts.some(Boolean)?repeatedFinancialHeaderText(pageChunks):new Set<string>();
    for(let pageIndex=0;pageIndex<pageChunks.length;pageIndex++){
      const pageNo=pageIndex+1,sourceChunks=pageChunks[pageIndex];
      const maxY=Math.max(0,...sourceChunks.map(item=>item.y)),headerThreshold=maxY-200;
      const chunks=spatialLayouts[pageIndex]
        ?sourceChunks.filter(item=>item.y<headerThreshold||!repeatedHeaderText.has(clean(item.text).toLowerCase()))
        :sourceChunks;
      if(blankPages.has(pageNo))continue;
      if(!chunks.length){
        tables.push({
          id:`page-${pageNo}-scan`,page:pageNo,sourcePages:[pageNo],kind:"text",title:`Page ${pageNo} · OCR required`,
          columns:["Text"],rows:[[""]],text:"",confidence:0,cellConfidence:0,structureConfidence:0,reviewRequired:true,
          fallbackReason:"No machine-readable text was present on this page",
        });
        continue;
      }
      const result=extractGeneralPdfPage(chunks,pageNo,spatialLayouts[pageIndex]),pageConfidence=ocrConfidence.get(pageNo);
      if(pageConfidence!==undefined)for(const section of result.tables){
        section.cellConfidence=Math.min(section.cellConfidence??section.confidence,Math.round(pageConfidence));
        section.confidence=Math.min(section.confidence,Math.max(50,Math.round(pageConfidence)));
        section.reviewRequired=section.reviewRequired||pageConfidence<88;
        if(pageConfidence<88)section.fallbackReason=[section.fallbackReason,"OCR text requires verification"].filter(Boolean).join(" · ");
      }
      tables.push(...result.tables);warnings.push(...result.warnings);
    }
    // PDF Tools presents extraction page by page. Keep page boundaries intact
    // instead of merging structurally similar tables across source pages.
    const fragmented=flagStructuralFragments(repairSpatialPageBoundaries(tables));
    const invoice=invoiceSections(fragmented.sections);
    return {pages:pdf.numPages,nativePages,scannedPages,ocrPages,ocrEngine,tables:invoice||fragmented.sections,warnings:[...warnings,...fragmented.warnings,...(invoice?["Invoice layout detected; header, items, totals and notes were structured for accounting export"]:[])]};
  }finally{await pdf.destroy();}
}
