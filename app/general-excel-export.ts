import { strToU8, zipSync } from "fflate";
import { normalizeGeneralPdfSections, type GeneralPdfTable } from "./general-pdf-extractor.ts";
import { compileGeneralFormula, evaluateGeneralFormula } from "./general-formulas.ts";
import { hasInvoiceSections } from "./invoice-extractor.ts";

const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc=(value:string)=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
function columnName(index:number){let value="";for(let current=index+1;current;current=Math.floor((current-1)/26))value=String.fromCharCode(65+(current-1)%26)+value;return value;}
function cell(ref:string,value:string,style=0,formula?:string){
  const normalized=value.trim(),accountingNegative=/^(?:\(-\)|\()\s*/.test(normalized);
  const numericText=normalized.replace(/^\(\-\)\s*/,"-").replace(/^\((.*)\)$/,"-$1").replace(/[₹,$€£\s]/g,"");
  const number=Number(numericText);
  if(normalized&&Number.isFinite(number)&&/^(?:\(-\)\s*|\(\s*)?-?[₹$€£]?\s*\d[\d,]*(?:\.\d+)?%?\)?$/.test(normalized)){
    const signed=accountingNegative?-Math.abs(number):number;
    const numeric=normalized.endsWith("%")?signed/100:signed;
    const numericStyle=normalized.endsWith("%")?5:style===2?2:style||4;
    return formula?`<c r="${ref}" s="${numericStyle}"><f>${esc(formula)}</f><v>${numeric}</v></c>`:`<c r="${ref}" s="${numericStyle}"><v>${numeric}</v></c>`;
  }
  if(formula)return `<c r="${ref}" s="${style}"><f>${esc(formula)}</f><v></v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

type WorkbookRow={values:string[];style:number;height?:number;merge?:boolean;formulaSection?:GeneralPdfTable};
const isFinancialStatement=(section:GeneralPdfTable)=>section.kind==="table"
  &&section.fallbackReason?.includes("Mirrored financial statement columns");

function sheetXml(documentName:string,tables:GeneralPdfTable[]){
  const sections=normalizeGeneralPdfSections(tables);
  const width=Math.max(4,...sections.map(section=>section.kind==="table"?section.columns.length:1));
  const lastColumn=columnName(width-1);
  const output:WorkbookRow[]=[
    {values:[documentName],style:3,height:30,merge:true},
    {values:[""],style:0,height:8,merge:true},
  ];
  for(const section of sections){
    output.push({
      values:[section.title],
      style:1,height:24,merge:true,
    });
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
  return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastColumn}${Math.max(1,output.length)}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${Array.from({length:width},(_,index)=>`<col min="${index+1}" max="${index+1}" width="${index===0?32:22}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.join("")}</sheetData>${merges.length?`<mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`:""}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="${width>5?"landscape":"portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

type FinancialStatementGroup={title:string;columns:string[];rows:string[][]};

function financialStatementGroups(tables:GeneralPdfTable[]){
  const sections=normalizeGeneralPdfSections(tables).filter(isFinancialStatement);
  const groups:FinancialStatementGroup[]=[];
  for(const section of sections){
    const previous=groups.at(-1);
    if(previous&&previous.title===section.title&&previous.columns.join("\u0000")===section.columns.join("\u0000")){
      previous.rows.push(...section.rows.map(row=>[...row]));
    }else groups.push({title:section.title,columns:[...section.columns],rows:section.rows.map(row=>[...row])});
  }
  return groups;
}

function financialStatementSheetXml(group:FinancialStatementGroup){
  const width=8,lastColumn=columnName(width-1),leftLabel=group.columns[1]||"Debit",rightLabel=group.columns[5]||"Credit";
  const output:WorkbookRow[]=[
    {values:[group.title],style:3,height:32,merge:true},
    {values:[leftLabel,"","","",rightLabel],style:12,height:24},
    {values:["Previous year","Particulars","Current year","Total","Previous year","Particulars","Current year","Total"],style:2,height:28},
  ];
  for(const row of group.rows){
    const labels=[row[1]||"",row[5]||""].filter(Boolean);
    const numericCount=[0,2,3,4,6,7].filter(index=>row[index]?.trim()).length;
    const total=labels.some(value=>/^total$/i.test(value.trim()));
    const heading=!numericCount&&labels.length>0;
    output.push({
      values:Array.from({length:width},(_,column)=>row[column]||""),
      style:total?14:heading?13:0,
      height:Math.max(22,18+Math.ceil(Math.max(row[1]?.length||0,row[5]?.length||0)/40)*12),
    });
  }
  const merges:string[]=[];
  const rows=output.map((row,rowIndex)=>{
    const number=rowIndex+1;
    if(row.merge)merges.push(`A${number}:${lastColumn}${number}`);
    if(number===2){merges.push("A2:D2","E2:H2");}
    const values=Array.from({length:row.merge?1:width},(_,column)=>row.values[column]||"");
    return `<row r="${number}"${row.height?` ht="${row.height}" customHeight="1"`:""}>${values.map((value,column)=>cell(`${columnName(column)}${number}`,value,row.style)).join("")}</row>`;
  });
  const columns=[18,36,18,18,18,36,18,18].map((columnWidth,index)=>`<col min="${index+1}" max="${index+1}" width="${columnWidth}" customWidth="1"/>`).join("");
  return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastColumn}${Math.max(1,output.length)}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${columns}</cols><sheetData>${rows.join("")}</sheetData>${merges.length?`<mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`:""}<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0" paperSize="9"/></worksheet>`;
}

type InvoiceCell={ref:string;value:string;style?:number};

function invoiceSheetXml(tables:GeneralPdfTable[]){
  const sections=normalizeGeneralPdfSections(tables);
  const header=sections.find(section=>section.invoiceRole==="header");
  const items=sections.find(section=>section.invoiceRole==="items");
  const totals=sections.find(section=>section.invoiceRole==="totals");
  const notes=sections.find(section=>section.invoiceRole==="notes");
  const fields=new Map(header?.rows.map(row=>[row[0].toLowerCase(),row[1]||""])||[]);
  const noteFields=new Map(notes?.rows.map(row=>[row[0].toLowerCase(),row[1]||""])||[]);
  const field=(...names:string[])=>names.map(name=>fields.get(name.toLowerCase())).find(Boolean)||"";
  const note=(...names:string[])=>names.map(name=>noteFields.get(name.toLowerCase())).find(Boolean)||"";
  const merges:string[]=[];
  const rows:string[]=[];
  const addRow=(number:number,cells:InvoiceCell[],height=22)=>{
    rows.push(`<row r="${number}" ht="${height}" customHeight="1">${cells.map(item=>cell(item.ref,item.value,item.style??9)).join("")}</row>`);
  };
  const merge=(ref:string)=>merges.push(ref);

  merge("A1:J1");merge("K1:L1");
  addRow(1,[{ref:"A1",value:"Tax Invoice",style:3},{ref:"K1",value:"Original",style:10}],30);
  merge("A2:F2");merge("G2:H2");merge("I2:J2");
  addRow(2,[
    {ref:"A2",value:"FROM:",style:10},{ref:"G2",value:"Invoice No.",style:10},
    {ref:"I2",value:field("Invoice number")},{ref:"K2",value:"DATE:",style:10},{ref:"L2",value:field("Invoice date")},
  ]);
  merge("A3:F3");merge("G3:H3");merge("I3:L3");
  addRow(3,[
    {ref:"A3",value:field("Supplier")},{ref:"G3",value:"Service Category",style:10},
    {ref:"I3",value:field("Service category")},
  ],Math.max(62,22+field("Supplier").split("\n").length*16));
  merge("A4:F4");merge("G4:H4");merge("I4:J4");
  addRow(4,[
    {ref:"A4",value:"Invoice To. :",style:10},{ref:"G4",value:"GST NO",style:10},
    {ref:"I4",value:field("Supplier GSTIN")},{ref:"K4",value:"PAN No.",style:10},{ref:"L4",value:field("Supplier PAN")},
  ]);
  merge("A5:F5");merge("G5:H5");merge("I5:L5");
  addRow(5,[
    {ref:"A5",value:field("Customer")},{ref:"G5",value:"SAC / HSN No.",style:10},
    {ref:"I5",value:field("SAC / HSN","SAC","HSN")},
  ],Math.max(70,22+field("Customer").split("\n").length*16));
  merge("A6:B6");merge("C6:L6");
  addRow(6,[{ref:"A6",value:"Registration Number",style:10},{ref:"C6",value:field("Registration number","Customer registration / GSTIN")}]);
  merge("A7:L7");addRow(7,[{ref:"A7",value:"",style:0}],10);

  merge("A8:F8");merge("G8:H8");merge("I8:J8");merge("K8:L8");
  addRow(8,[
    {ref:"A8",value:"Code / Description",style:2},{ref:"G8",value:"Quantity",style:2},
    {ref:"I8",value:"Rate (Rs.)",style:2},{ref:"K8",value:"Amount In (Rs.)",style:2},
  ],26);

  let rowNumber=9;
  for(const source of items?.rows||[]){
    merge(`A${rowNumber}:F${rowNumber}`);merge(`G${rowNumber}:H${rowNumber}`);
    merge(`I${rowNumber}:J${rowNumber}`);merge(`K${rowNumber}:L${rowNumber}`);
    const description=source[0]||"";
    addRow(rowNumber,[
      {ref:`A${rowNumber}`,value:description},{ref:`G${rowNumber}`,value:source[1]||""},
      {ref:`I${rowNumber}`,value:source[2]||"",style:4},{ref:`K${rowNumber}`,value:source[3]||"",style:4},
    ],Math.max(44,18+description.split("\n").length*17));
    rowNumber++;
  }

  for(const source of totals?.rows||[]){
    const label=[source[0],source[1]].filter(Boolean).join(source[1]?.includes("%")?" @":" ");
    const grand=/grand\s+total/i.test(source[0]||"");
    merge(`A${rowNumber}:J${rowNumber}`);merge(`K${rowNumber}:L${rowNumber}`);
    addRow(rowNumber,[
      {ref:`A${rowNumber}`,value:label,style:grand?10:9},
      {ref:`K${rowNumber}`,value:source[2]||"",style:grand?11:4},
    ],24);
    rowNumber++;
  }

  merge(`A${rowNumber}:L${rowNumber}`);
  addRow(rowNumber,[{ref:`A${rowNumber}`,value:"Total Invoice Value in Words (INR) :",style:10}],24);rowNumber++;
  merge(`A${rowNumber}:L${rowNumber}`);
  addRow(rowNumber,[{ref:`A${rowNumber}`,value:note("Amount in words")}],34);rowNumber++;
  merge(`A${rowNumber}:B${rowNumber}`);merge(`C${rowNumber}:L${rowNumber}`);
  addRow(rowNumber,[
    {ref:`A${rowNumber}`,value:"Payment Terms :",style:10},
    {ref:`C${rowNumber}`,value:note("Payment terms")},
  ],28);rowNumber++;
  merge(`A${rowNumber}:G${rowNumber}`);merge(`H${rowNumber}:L${rowNumber}`);
  addRow(rowNumber,[{ref:`A${rowNumber}`,value:"",style:0},{ref:`H${rowNumber}`,value:"FOR.",style:10}],44);rowNumber++;
  merge(`A${rowNumber}:G${rowNumber}`);merge(`H${rowNumber}:L${rowNumber}`);
  addRow(rowNumber,[
    {ref:`A${rowNumber}`,value:"",style:0},
    {ref:`H${rowNumber}`,value:note("Signatory","Authorization")||"Authorised Signatory",style:9},
  ],48);

  const columns=Array.from({length:12},(_,index)=>`<col min="${index+1}" max="${index+1}" width="${index<6?12:index<8?10:12}" customWidth="1"/>`).join("");
  return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:L${rowNumber}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews><sheetFormatPr defaultRowHeight="20"/><cols>${columns}</cols><sheetData>${rows.join("")}</sheetData><mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join("")}</mergeCells><pageMargins left="0.25" right="0.25" top="0.35" bottom="0.35" header="0.15" footer="0.15"/><pageSetup orientation="portrait" fitToWidth="1" fitToHeight="1" paperSize="9"/></worksheet>`;
}

export function buildGeneralPdfWorkbook(documentName:string,tables:GeneralPdfTable[]){
  const invoice=hasInvoiceSections(tables);
  const financial=tables.some(isFinancialStatement);
  const usedNames=new Set<string>();
  const uniqueSheetName=(value:string)=>{
    const cleanName=value.replace(/[\\/*?:[\]]/g," ").replace(/\s+/g," ").trim().slice(0,31)||"Document";
    let candidate=cleanName,suffix=2;
    while(usedNames.has(candidate.toLowerCase())){
      const marker=` ${suffix++}`;candidate=`${cleanName.slice(0,31-marker.length)}${marker}`;
    }
    usedNames.add(candidate.toLowerCase());return candidate;
  };
  const sheets=invoice
    ?[{name:uniqueSheetName("Invoice"),xml:invoiceSheetXml(tables)}]
    :financial
      ?financialStatementGroups(tables).map(group=>({name:uniqueSheetName(group.title==="Trading Account and Profit & Loss"?"Trading & P&L":group.title),xml:financialStatementSheetXml(group)}))
      :[{name:uniqueSheetName("Editable document"),xml:sheetXml(documentName,tables)}];
  const contentTypes=`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,index)=>`<Override PartName="/xl/worksheets/sheet${index+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels=`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const workbook=`${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet,index)=>`<sheet name="${esc(sheet.name)}" sheetId="${index+1}" r:id="rId${index+1}"/>`).join("")}</sheets><calcPr calcMode="auto"/></workbook>`;
  const workbookRels=`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,index)=>`<Relationship Id="rId${index+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index+1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const styles=`${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts><fonts count="5"><font><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FF143F35"/><sz val="18"/><name val="Aptos Display"/></font><font><color rgb="FF59615C"/><sz val="10"/><name val="Aptos"/></font><font><b/><color rgb="FF7A4B10"/><sz val="10"/><name val="Aptos"/></font></fonts><fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF143F35"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEAF2EC"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2D8"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F0EA"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFD9D4C8"/></left><right style="thin"><color rgb="FFD9D4C8"/></right><top style="thin"><color rgb="FFD9D4C8"/></top><bottom style="thin"><color rgb="FFD9D4C8"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf><xf numFmtId="10" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="3" fillId="5" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const workbookStyles=styles
    .replace('<fonts count="5">','<fonts count="6">')
    .replace("</fonts>",'<font><b/><color rgb="FF1C2621"/><sz val="10"/><name val="Aptos"/></font></fonts>')
    .replace('<borders count="2">','<borders count="3">')
    .replace("</borders>",'<border><left style="thin"><color rgb="FFB9C7BE"/></left><right style="thin"><color rgb="FFB9C7BE"/></right><top style="double"><color rgb="FF143F35"/></top><bottom style="double"><color rgb="FF143F35"/></bottom><diagonal/></border></borders>')
    .replace('<cellXfs count="9">','<cellXfs count="15">')
    .replace("</cellXfs>",'<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="5" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="5" fillId="3" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="5" fillId="5" borderId="2" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf></cellXfs>');
  const now=new Date().toISOString(),core=`${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(documentName)}</dc:title><dc:creator>LedgerLift</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;
  const app=`${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>LedgerLift</Application><TitlesOfParts><vt:vector xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes" size="${sheets.length}" baseType="lpstr">${sheets.map(sheet=>`<vt:lpstr>${esc(sheet.name)}</vt:lpstr>`).join("")}</vt:vector></TitlesOfParts></Properties>`;
  const files:Record<string,Uint8Array>={
    "[Content_Types].xml":strToU8(contentTypes),"_rels/.rels":strToU8(rootRels),"xl/workbook.xml":strToU8(workbook),
    "xl/_rels/workbook.xml.rels":strToU8(workbookRels),"xl/styles.xml":strToU8(workbookStyles),
    "docProps/core.xml":strToU8(core),"docProps/app.xml":strToU8(app),
  };
  sheets.forEach((sheet,index)=>{files[`xl/worksheets/sheet${index+1}.xml`]=strToU8(sheet.xml);});
  return zipSync(files,{level:6});
}
