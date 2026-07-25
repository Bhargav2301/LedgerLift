import type { GeneralPdfTable } from "./general-pdf-extractor.ts";

export type TextTableInference={
  columns:string[];
  rows:string[][];
  confidence:number;
  method:"delimiter"|"key-value"|"fixed-width"|"manual";
  inferredHeaders:boolean;
};

const clean=(value:string)=>value.replace(/\s+/g," ").trim();
const normalized=(value:string)=>clean(value).toLowerCase().replace(/[^a-z0-9]+/g," ");

function levenshtein(left:string,right:string){
  const a=normalized(left),b=normalized(right),matrix=Array.from({length:a.length+1},()=>Array<number>(b.length+1).fill(0));
  for(let row=0;row<=a.length;row++)matrix[row][0]=row;
  for(let column=0;column<=b.length;column++)matrix[0][column]=column;
  for(let row=1;row<=a.length;row++)for(let column=1;column<=b.length;column++){
    matrix[row][column]=Math.min(matrix[row-1][column]+1,matrix[row][column-1]+1,matrix[row-1][column-1]+(a[row-1]===b[column-1]?0:1));
  }
  return matrix[a.length][b.length];
}

export function columnSimilarity(left:string,right:string){
  const a=normalized(left),b=normalized(right);
  if(!a||!b)return 0;
  if(a===b)return 1;
  if(/^column \d+$/.test(a)&&/^column \d+$/.test(b))return .7;
  if(a.includes(b)||b.includes(a))return .82;
  return 1-levenshtein(a,b)/Math.max(a.length,b.length);
}

export function suggestColumnMapping(target:string[],source:string[]){
  const used=new Set<number>();
  return source.map((column,index)=>{
    let best=-1,score=0;
    target.forEach((candidate,targetIndex)=>{
      if(used.has(targetIndex))return;
      const next=columnSimilarity(candidate,column);
      if(next>score){score=next;best=targetIndex;}
    });
    if(best>=0&&score>=.62){used.add(best);return best;}
    return target.length+index;
  });
}

export function mergeTablesWithMapping(previous:GeneralPdfTable,current:GeneralPdfTable,mapping:number[]){
  const requestedNew=[...new Set(mapping.filter(target=>target>=previous.columns.length))].sort((a,b)=>a-b);
  const normalizedMapping=mapping.map(target=>target<previous.columns.length?target:previous.columns.length+requestedNew.indexOf(target));
  const columns=[...previous.columns];
  current.columns.forEach((column,index)=>{
    const target=normalizedMapping[index];
    if(target>=columns.length)columns[target]=column||`Column ${target+1}`;
  });
  const width=columns.length;
  const pad=(row:string[])=>Array.from({length:width},(_,index)=>row[index]||"");
  const mapped=current.rows.map(row=>{
    const output=Array<string>(width).fill("");
    current.columns.forEach((_,index)=>{const target=normalizedMapping[index];if(target>=0&&target<width)output[target]=row[index]||"";});
    return output;
  });
  const pages=[...new Set([...(previous.sourcePages||[previous.page]),...(current.sourcePages||[current.page])])].sort((a,b)=>a-b);
  return {
    ...previous,
    sourcePages:pages,
    page:pages[0],
    title:`Pages ${pages[0]}–${pages.at(-1)} · Merged table`,
    columns,
    rows:[...previous.rows.map(pad),...mapped],
    confidence:Math.min(previous.confidence,current.confidence),
    structureConfidence:Math.min(previous.structureConfidence??previous.confidence,current.structureConfidence??current.confidence),
    reviewRequired:previous.reviewRequired||current.reviewRequired,
    fallbackReason:[previous.fallbackReason,current.fallbackReason,"Columns reconciled during merge"].filter(Boolean).join(" · "),
    inferredHeaders:previous.inferredHeaders||current.inferredHeaders,
  } satisfies GeneralPdfTable;
}

function consistentRows(rows:string[][]){
  const widths=new Map<number,number>();
  rows.forEach(row=>widths.set(row.length,(widths.get(row.length)||0)+1));
  const [width,count]=[...widths.entries()].sort((a,b)=>b[1]-a[1])[0]||[0,0];
  return {width,count,ratio:count/Math.max(1,rows.length)};
}

export function inferEditableTextTable(value:string):TextTableInference|null{
  const lines=value.split(/\r?\n/).map(line=>line.trimEnd()).filter(line=>line.trim());
  if(lines.length<2)return null;
  const candidates=[
    {method:"delimiter" as const,rows:lines.map(line=>line.split(/\s*\|\s*/).map(clean)),active:lines.filter(line=>line.includes("|")).length},
    {method:"delimiter" as const,rows:lines.map(line=>line.split(/\t+/).map(clean)),active:lines.filter(line=>line.includes("\t")).length},
    {method:"fixed-width" as const,rows:lines.map(line=>line.trim().split(/\s{2,}/).map(clean)),active:lines.filter(line=>/\s{2,}/.test(line.trim())).length},
  ];
  const best=candidates.filter(item=>item.active>=2).map(item=>({...item,...consistentRows(item.rows)})).filter(item=>item.width>=2&&item.ratio>=.6).sort((a,b)=>b.ratio-a.ratio||b.active-a.active)[0];
  if(best){
    const rows=best.rows.filter(row=>Math.abs(row.length-best.width)<=1).map(row=>Array.from({length:best.width},(_,index)=>row[index]||""));
    const header=rows[0],headerLike=header.every(cell=>cell&&!/^[₹$€£]?\s*-?\d[\d,.]*%?$/.test(cell));
    return {columns:headerLike?header:Array.from({length:best.width},(_,index)=>`Inferred column ${index+1}`),rows:headerLike?rows.slice(1):rows,confidence:Math.round(68+best.ratio*20),method:best.method,inferredHeaders:!headerLike};
  }
  const pairs=lines.map(line=>line.match(/^([^:]{2,60}):\s*(.+)$/)).filter((match):match is RegExpMatchArray=>Boolean(match));
  if(pairs.length/lines.length>=.6&&pairs.length>=2)return {columns:["Field","Value"],rows:pairs.map(match=>[clean(match[1]),clean(match[2])]),confidence:82,method:"key-value",inferredHeaders:false};
  return null;
}

export function tableFromBoundaries(value:string,boundaries:number[]):TextTableInference|null{
  const lines=value.split(/\r?\n/).filter(line=>line.trim()),cuts=[...new Set(boundaries.filter(Number.isInteger).filter(value=>value>0))].sort((a,b)=>a-b);
  if(lines.length<2||!cuts.length)return null;
  const rows=lines.map(line=>{
    const values:string[]=[];let start=0;
    for(const cut of cuts){values.push(line.slice(start,cut).trim());start=cut;}
    values.push(line.slice(start).trim());return values;
  });
  const header=rows[0],width=cuts.length+1;
  return {columns:header.map((cell,index)=>cell||`Inferred column ${index+1}`),rows:rows.slice(1).map(row=>Array.from({length:width},(_,index)=>row[index]||"")),confidence:76,method:"manual",inferredHeaders:header.some(cell=>!cell)};
}
