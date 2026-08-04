import { normalizeGeneralPdfSections, type GeneralPdfTable } from "./general-pdf-extractor.ts";

const columnName=(index:number)=>{let value="";for(let current=index+1;current;current=Math.floor((current-1)/26))value=String.fromCharCode(65+(current-1)%26)+value;return value;};
const numeric=(value:string)=>{const parsed=Number(value.replace(/[₹,$€£%\s]/g,""));return Number.isFinite(parsed)?parsed:0;};

export function compileGeneralFormula(section:GeneralPdfTable,formula:string,excelRow:number){
  let output=formula.trim();if(!output.startsWith("="))output=`=${output}`;
  section.columns.forEach((column,index)=>{
    const token=new RegExp(`\\[${column.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}\\]`,"gi");
    output=output.replace(token,`${columnName(index)}${excelRow}`);
  });
  output=output.replace(/\{([A-Z]+)\}/g,(_,column:string)=>`${column}${excelRow}`).replace(/\{row\}/gi,String(excelRow));
  return output.slice(1);
}

export function evaluateGeneralFormula(section:GeneralPdfTable,row:string[],formula:string){
  let expression=formula.trim().replace(/^=/,"");
  section.columns.forEach((column,index)=>{
    const token=new RegExp(`\\[${column.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}\\]`,"gi");
    expression=expression.replace(token,String(numeric(row[index]||"")));
  });
  expression=expression.replace(/\{([A-Z]+)\}/g,(_,letters:string)=>{
    let index=0;for(const letter of letters)index=index*26+letter.charCodeAt(0)-64;
    return String(numeric(row[index-1]||""));
  });
  if(!/^[\d+\-*/().\s]+$/.test(expression))return "";
  try{
    const result=Function(`"use strict";return (${expression})`)();
    return typeof result==="number"&&Number.isFinite(result)?String(Math.round((result+Number.EPSILON)*1e8)/1e8):"";
  }catch{return "";}
}

export function materializeGeneralPdfSections(tables:GeneralPdfTable[]){
  return normalizeGeneralPdfSections(tables).map(section=>section.kind!=="table"?section:{
    ...section,
    rows:section.rows.map(row=>{
      const next=Array.from({length:section.columns.length},(_,index)=>row[index]||"");
      for(const formula of section.formulaColumns||[])next[formula.columnIndex]=evaluateGeneralFormula(section,next,formula.formula);
      return next;
    }),
  });
}
