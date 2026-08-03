import { strToU8, zipSync } from "fflate";
import type { GeneralPdfTable } from "./general-pdf-extractor.ts";

const safeFileName=(value:string)=>value.replace(/[^a-z0-9._-]+/gi,"_").replace(/^_+|_+$/g,"")||"table";
const cell=(value:string)=>{
  const normalized=String(value??"").replace(/\r\n?/g,"\n");
  return /[",\n]/.test(normalized)?`"${normalized.replace(/"/g,'""')}"`:normalized;
};
function csvText(table:GeneralPdfTable){
  if(table.kind!=="table")throw new Error("Only extracted tables can be exported as CSV");
  return [table.columns,...table.rows].map(row=>row.map(cell).join(",")).join("\r\n");
}

export function buildGeneralTableCsv(table:GeneralPdfTable){
  return strToU8(`\uFEFF${csvText(table)}`);
}

export function buildGeneralTablesCsvArchive(documentName:string,tables:GeneralPdfTable[]){
  const files:Record<string,Uint8Array>={},used=new Set<string>();
  const exported=tables.filter(table=>table.kind==="table");
  const invoiceRoles=new Set(exported.map(table=>table.invoiceRole).filter(Boolean));
  const invoicePackage=["header","items","totals","notes"].every(role=>invoiceRoles.has(role as GeneralPdfTable["invoiceRole"]));
  exported.forEach((table,index)=>{
    const page=table.sourcePages?.[0]||table.page||1;
    const base=safeFileName(invoicePackage&&table.invoiceRole
      ?`${documentName}_invoice_${table.invoiceRole}`
      :`${documentName}_page_${page}_table_${index+1}`);
    let name=`${base}.csv`,suffix=2;
    while(used.has(name))name=`${base}_${suffix++}.csv`;
    used.add(name);files[name]=buildGeneralTableCsv(table);
  });
  if(!Object.keys(files).length)throw new Error("No extracted tables are available for CSV export");
  return zipSync(files,{level:6});
}
