import { strToU8, zipSync } from "fflate";
import type { GeneralPdfTable } from "./general-pdf-extractor";

const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc=(value:string)=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function columnName(index:number){let value="";for(let current=index+1;current;current=Math.floor((current-1)/26))value=String.fromCharCode(65+(current-1)%26)+value;return value;}
function cell(ref:string,value:string,style=0){
  const normalized=value.trim(),number=Number(normalized.replace(/[₹,$\s]/g,""));
  if(normalized&&Number.isFinite(number)&&/^-?[₹$]?\s*\d[\d,]*(?:\.\d+)?$/.test(normalized))return `<c r="${ref}" s="${style===1?1:2}"><v>${number}</v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}
function sheetXml(table:GeneralPdfTable){
  const width=Math.max(1,table.columns.length),rows=[
    `<row r="1" ht="22" customHeight="1">${table.columns.map((value,index)=>cell(`${columnName(index)}1`,value,1)).join("")}</row>`,
    ...table.rows.map((row,rowIndex)=>`<row r="${rowIndex+2}">${Array.from({length:width},(_,column)=>cell(`${columnName(column)}${rowIndex+2}`,row[column]||"")).join("")}</row>`),
  ];
  const lastRow=Math.max(1,table.rows.length+1),lastColumn=columnName(width-1);
  return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastColumn}${lastRow}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="17"/><cols>${Array.from({length:width},(_,index)=>`<col min="${index+1}" max="${index+1}" width="${index===0?24:18}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.join("")}</sheetData><autoFilter ref="A1:${lastColumn}${lastRow}"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>`;
}
function uniqueSheetNames(tables:GeneralPdfTable[]){
  const used=new Set<string>();
  return tables.map((table,index)=>{
    const base=(table.title||`Table ${index+1}`).replace(/[\\/?*[\]:]/g," ").replace(/\s+/g," ").trim().slice(0,31)||`Table ${index+1}`;
    let name=base,suffix=2;while(used.has(name.toLowerCase())){const tail=` ${suffix++}`;name=`${base.slice(0,31-tail.length)}${tail}`;}used.add(name.toLowerCase());return name;
  });
}

export function buildGeneralPdfWorkbook(documentName:string,tables:GeneralPdfTable[]){
  const safeTables=tables.length?tables:[{id:"empty",page:1,title:"Extracted content",columns:["Text"],rows:[],confidence:0}],names=uniqueSheetNames(safeTables);
  const overrides=safeTables.map((_,index)=>`<Override PartName="/xl/worksheets/sheet${index+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("");
  const contentTypes=`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels=`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const workbook=`${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name,index)=>`<sheet name="${esc(name)}" sheetId="${index+1}" r:id="rId${index+1}"/>`).join("")}</sheets><calcPr calcMode="auto"/></workbook>`;
  const workbookRels=`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${safeTables.map((_,index)=>`<Relationship Id="rId${index+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index+1}.xml"/>`).join("")}<Relationship Id="rId${safeTables.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const styles=`${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="10"/><name val="Aptos"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF143F35"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const now=new Date().toISOString(),core=`${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(documentName)}</dc:title><dc:creator>LedgerLift</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;
  const app=`${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>LedgerLift</Application></Properties>`;
  const files:Record<string,Uint8Array>={"[Content_Types].xml":strToU8(contentTypes),"_rels/.rels":strToU8(rootRels),"xl/workbook.xml":strToU8(workbook),"xl/_rels/workbook.xml.rels":strToU8(workbookRels),"xl/styles.xml":strToU8(styles),"docProps/core.xml":strToU8(core),"docProps/app.xml":strToU8(app)};
  safeTables.forEach((table,index)=>{files[`xl/worksheets/sheet${index+1}.xml`]=strToU8(sheetXml(table));});
  return zipSync(files,{level:6});
}
