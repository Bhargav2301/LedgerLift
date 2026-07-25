import { strToU8, zipSync } from "fflate";
import { normalizeGeneralPdfSections, type GeneralPdfTable } from "./general-pdf-extractor.ts";
import { compileGeneralFormula, evaluateGeneralFormula } from "./general-formulas.ts";

const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc=(value:string)=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function columnName(index:number){let value="";for(let current=index+1;current;current=Math.floor((current-1)/26))value=String.fromCharCode(65+(current-1)%26)+value;return value;}
function cell(ref:string,value:string,style=0,formula?:string){
  const normalized=value.trim(),number=Number(normalized.replace(/[₹,$€£\s]/g,""));
  if(normalized&&Number.isFinite(number)&&/^-?[₹$€£]?\s*\d[\d,]*(?:\.\d+)?%?$/.test(normalized)){
    const numeric=normalized.endsWith("%")?number/100:number;
    return formula?`<c r="${ref}" s="${normalized.endsWith("%")?5:style===2?2:4}"><f>${esc(formula)}</f><v>${numeric}</v></c>`:`<c r="${ref}" s="${normalized.endsWith("%")?5:style===2?2:4}"><v>${numeric}</v></c>`;
  }
  if(formula)return `<c r="${ref}" s="${style}"><f>${esc(formula)}</f><v></v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

type WorkbookRow={values:string[];style:number;height?:number;merge?:boolean;formulaSection?:GeneralPdfTable};

function sheetXml(documentName:string,tables:GeneralPdfTable[]){
  const sections=normalizeGeneralPdfSections(tables);
  const width=Math.max(4,...sections.map(section=>section.kind==="table"?section.columns.length:1));
  const lastColumn=columnName(width-1);
  const output:WorkbookRow[]=[
    {values:[documentName],style:3,height:30,merge:true},
    {values:[`Unified editable extraction · ${sections.length} section${sections.length===1?"":"s"} · ${new Set(sections.flatMap(section=>section.sourcePages||[section.page])).size} source page${new Set(sections.flatMap(section=>section.sourcePages||[section.page])).size===1?"":"s"}`],style:6,height:24,merge:true},
    {values:[""],style:0,height:8,merge:true},
  ];
  for(const section of sections){
    const pages=section.sourcePages||[section.page];
    output.push({
      values:[`${section.title}  |  Source ${pages.length===1?`page ${pages[0]}`:`pages ${pages[0]}–${pages.at(-1)}`}  |  ${section.cellConfidence??section.confidence}% cell confidence  |  ${section.structureConfidence??section.confidence}% structure confidence${section.reviewRequired?"  |  REVIEW REQUIRED":""}`],
      style:section.reviewRequired?7:1,height:24,merge:true,
    });
    if(section.fallbackReason)output.push({values:[`Review note: ${section.fallbackReason}`],style:8,height:22,merge:true});
    if(section.kind==="text"){
      const paragraphs=(section.text||section.rows.map(row=>row[0]||"").join("\n")).split(/\n/);
      for(const paragraph of paragraphs)output.push({values:[paragraph],style:0,height:Math.max(20,Math.min(90,18+Math.ceil(paragraph.length/105)*15)),merge:true});
    }else{
      output.push({values:section.columns,style:2,height:22});
      section.rows.forEach(row=>output.push({
        values:Array.from({length:section.columns.length},(_,index)=>{
          const formula=section.formulaColumns?.find(item=>item.columnIndex===index);
          return formula?evaluateGeneralFormula(section,row,formula.formula):row[index]||"";
        }),
        style:0,height:22,formulaSection:section,
      }));
    }
    output.push({values:[""],style:0,height:9,merge:true});
  }
  if(!sections.length)output.push({values:["No extracted content"],style:8,height:24,merge:true});
  const merges:string[]=[];
  const rows=output.map((row,rowIndex)=>{
    const number=rowIndex+1;
    if(row.merge&&width>1)merges.push(`A${number}:${lastColumn}${number}`);
    const values=Array.from({length:row.merge?1:width},(_,column)=>row.values[column]||"");
    return `<row r="${number}"${row.height?` ht="${row.height}" customHeight="1"`:""}>${values.map((value,column)=>{
      const formula=row.formulaSection?.formulaColumns?.find(item=>item.columnIndex===column);
      return cell(`${columnName(column)}${number}`,value,row.style,formula?compileGeneralFormula(row.formulaSection as GeneralPdfTable,formula.formula,number):undefined);
    }).join("")}</row>`;
  });
  return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastColumn}${Math.max(1,output.length)}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${Array.from({length:width},(_,index)=>`<col min="${index+1}" max="${index+1}" width="${index===0?32:22}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.join("")}</sheetData>${merges.length?`<mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`:""}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="${width>5?"landscape":"portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

export function buildGeneralPdfWorkbook(documentName:string,tables:GeneralPdfTable[]){
  const contentTypes=`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels=`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const workbook=`${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Editable document" sheetId="1" r:id="rId1"/></sheets><calcPr calcMode="auto"/></workbook>`;
  const workbookRels=`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const styles=`${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts><fonts count="5"><font><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FF143F35"/><sz val="18"/><name val="Aptos Display"/></font><font><color rgb="FF59615C"/><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FF7A4B10"/><sz val="10"/><name val="Aptos"/></font></fonts><fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF143F35"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEAF2EC"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2D8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F0EA"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD9D4C8"/></left><right style="thin"><color rgb="FFD9D4C8"/></right><top style="thin"><color rgb="FFD9D4C8"/></top><bottom style="thin"><color rgb="FFD9D4C8"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="10" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="3" fillId="5" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const now=new Date().toISOString(),core=`${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(documentName)}</dc:title><dc:creator>LedgerLift</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;
  const app=`${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>LedgerLift</Application></Properties>`;
  return zipSync({
    "[Content_Types].xml":strToU8(contentTypes),"_rels/.rels":strToU8(rootRels),"xl/workbook.xml":strToU8(workbook),
    "xl/_rels/workbook.xml.rels":strToU8(workbookRels),"xl/styles.xml":strToU8(styles),"xl/worksheets/sheet1.xml":strToU8(sheetXml(documentName,tables)),
    "docProps/core.xml":strToU8(core),"docProps/app.xml":strToU8(app),
  },{level:6});
}
