import { strToU8, zipSync } from "fflate";
import { analyzeTransactionPatterns, type PatternSheetId } from "./transaction-patterns.ts";

export type ExcelTransaction = {
  page:number; date:string; narration:string; ref:string; debit:number; credit:number;
  balance:number; validation:"Valid"|"Review"; confidence:number; issue?:string;
};
export type ExcelJob = {
  name:string; bank:string; period:string; pages:number; rows:ExcelTransaction[]; scannedPages?:number;
};
export type ExcelIdentity = { companyName?:string; legalName?:string; gstin?:string; exportFooter?:string; exportedBy?:string; reviewedBy?:string };
export type ExcelExportOptions={analysisSheets?:PatternSheetId[]};

type PreparedRow = ExcelTransaction & {
  statement:string; dateValue:Date|null; dateSerial:number|null; month:string; opening:number; closing:number;
  calculatedBalance:number; variance:number; calculatedClosing:number;
  statementStart:boolean; debitRank:number; creditRank:number;
  sourceExcelRow:number;
};

const XML_HEADER='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc=(value:string)=>value.replace(/[&<>'"]/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&apos;",'"':"&quot;"}[char]||char));
const colName=(index:number)=>{let value="";for(let n=index;n;n=Math.floor((n-1)/26))value=String.fromCharCode(65+(n-1)%26)+value;return value;};
const ref=(col:number,row:number)=>`${colName(col)}${row}`;
const textCell=(cell:string,value:string,style=0)=>`<c r="${cell}" s="${style}" t="inlineStr"><is><t${/^\s|\s$/.test(value)?' xml:space="preserve"':""}>${esc(value)}</t></is></c>`;
const blankCell=(cell:string,style=0)=>`<c r="${cell}" s="${style}"/>`;
const numberCell=(cell:string,value:number,style=0)=>`<c r="${cell}" s="${style}"><v>${Number.isFinite(value)?value:0}</v></c>`;
const formulaCell=(cell:string,formula:string,cached:number,style=0)=>`<c r="${cell}" s="${style}"><f>${esc(formula)}</f><v>${Number.isFinite(cached)?cached:0}</v></c>`;
const formulaTextCell=(cell:string,formula:string,cached:string,style=0)=>`<c r="${cell}" s="${style}" t="str"><f>${esc(formula)}</f><v>${esc(cached)}</v></c>`;
const rowXml=(row:number,cells:string,height=16)=>`<row r="${row}" ht="${height}" customHeight="1">${cells}</row>`;

function parseDate(value:string){
  const clean=value.trim();
  const numeric=clean.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if(numeric){const year=Number(numeric[3])+(numeric[3].length===2?2000:0);return new Date(Date.UTC(year,Number(numeric[2])-1,Number(numeric[1])));}
  const named=clean.match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  if(named){const month=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"].indexOf(named[2].toLowerCase());if(month>=0)return new Date(Date.UTC(Number(named[3]),month,Number(named[1])));}
  return null;
}
function excelSerial(date:Date){return Math.floor((date.getTime()-Date.UTC(1899,11,30))/86400000);}
function monthLabel(date:Date|null){return date?date.toLocaleString("en-GB",{month:"short",year:"numeric",timeZone:"UTC"}):"Undated";}
function displayDate(date:Date|null,fallback:string){return date?`${String(date.getUTCDate()).padStart(2,"0")}-${String(date.getUTCMonth()+1).padStart(2,"0")}-${date.getUTCFullYear()}`:fallback;}

function prepareRows(jobs:ExcelJob[]){
  const prepared:PreparedRow[]=[];
  for(const job of jobs){
    let calculatedBalance=job.rows.length?job.rows[0].balance-job.rows[0].credit+job.rows[0].debit:0;
    job.rows.forEach((row,index)=>{
      const dateValue=parseDate(row.date),opening=index===0?row.balance-row.credit+row.debit:0,closing=index===job.rows.length-1?row.balance:0;
      calculatedBalance+=row.credit-row.debit;
      const variance=row.balance-calculatedBalance;
      prepared.push({...row,statement:job.name,dateValue,dateSerial:dateValue?excelSerial(dateValue):null,month:monthLabel(dateValue),opening,closing,calculatedBalance,variance,calculatedClosing:index===job.rows.length-1?calculatedBalance:0,statementStart:index===0,debitRank:0,creditRank:0,sourceExcelRow:prepared.length+3});
    });
  }
  prepared.map((row,index)=>({row,index})).filter(item=>item.row.debit>0).sort((a,b)=>b.row.debit-a.row.debit||a.index-b.index).forEach((item,index)=>{prepared[item.index].debitRank=index+1;});
  prepared.map((row,index)=>({row,index})).filter(item=>item.row.credit>0).sort((a,b)=>b.row.credit-a.row.credit||a.index-b.index).forEach((item,index)=>{prepared[item.index].creditRank=index+1;});
  return prepared;
}

function stylesXml(){
  const fonts=[
    '<font><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FFFFFFFF"/><sz val="13"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FFEDF7F8"/><sz val="9"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FFFFFFFF"/><sz val="9"/><name val="Calibri"/></font>',
    '<font><color rgb="FF444444"/><sz val="10"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FF1A7A40"/><sz val="10"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FFC0392B"/><sz val="10"/><name val="Calibri"/></font>',
    '<font><color rgb="FF333333"/><sz val="10"/><name val="Calibri"/></font>',
    '<font><i/><color rgb="FF808080"/><sz val="8"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FFFFFFFF"/><sz val="12"/><name val="Calibri"/></font>',
    '<font><color rgb="FF111111"/><sz val="9"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FF1A7A40"/><sz val="9"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FFC0392B"/><sz val="9"/><name val="Calibri"/></font>',
    '<font><b/><color rgb="FF01696F"/><sz val="9"/><name val="Calibri"/></font>'
  ].join("");
  const fills=[
    '<fill><patternFill patternType="none"/></fill>','<fill><patternFill patternType="gray125"/></fill>',
    ...["01696F","0C4E54","EDF7F8","FFFFFF","EDFAF1","F5FDF7","FCEBE9","FFF5F4","1A7A40","C0392B"].map(color=>`<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`)
  ].join("");
  const border='<border><left style="thin"><color rgb="FFC8D6D7"/></left><right style="thin"><color rgb="FFC8D6D7"/></right><top style="thin"><color rgb="FFC8D6D7"/></top><bottom style="thin"><color rgb="FFC8D6D7"/></bottom><diagonal/></border>';
  const xf=(fontId:number,fillId:number,borderId=0,numFmtId=0,align="")=>`<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0" applyFont="1" applyFill="1"${borderId?' applyBorder="1"':""}${numFmtId?' applyNumberFormat="1"':""}${align?` applyAlignment="1"><alignment ${align}/></xf>`:"/>"}`;
  const xfs=[
    xf(0,0),xf(1,2,0,0,'horizontal="center" vertical="center"'),xf(2,3,0,0,'horizontal="center"'),xf(3,3,0,0,'horizontal="center"'),
    xf(4,3),xf(5,4),xf(5,5),xf(8,4,0,164,'horizontal="right"'),xf(6,4,0,164,'horizontal="right"'),xf(7,4,0,164,'horizontal="right"'),
    xf(9,0),xf(10,2,1,0,'horizontal="center" vertical="center" wrapText="1"'),xf(4,3,1,0,'horizontal="center" vertical="center" wrapText="1"'),
    xf(11,4,1),xf(11,5,1),xf(13,8,1,164,'horizontal="right"'),xf(12,6,1,164,'horizontal="right"'),xf(14,4,1,164,'horizontal="right"'),
    xf(12,6,1,0,'horizontal="center"'),xf(13,8,1,0,'horizontal="center"'),xf(4,3,1,164,'horizontal="right"'),
    xf(4,10,0,0,'horizontal="center"'),xf(4,11,0,0,'horizontal="center"'),xf(11,7,1),xf(12,7,1,164,'horizontal="right"'),
    xf(11,9,1),xf(13,9,1,164,'horizontal="right"'),xf(14,4,1,165,'horizontal="center"'),xf(14,5,1,165,'horizontal="center"'),
    xf(11,4,1,0,'horizontal="right"'),xf(11,5,1,0,'horizontal="right"'),xf(6,5,1,164,'horizontal="right"'),xf(7,5,1,164,'horizontal="right"')
  ].join("");
  return `${XML_HEADER}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00;[Red]-#,##0.00;0.00"/><numFmt numFmtId="165" formatCode="dd-mm-yyyy"/></numFmts><fonts count="15">${fonts}</fonts><fills count="12">${fills}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${border}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="33">${xfs}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleMedium9"/></styleSheet>`;
}

function summarySheet(jobs:ExcelJob[],rows:PreparedRow[],identity:ExcelIdentity={}){
  const last=Math.max(3,rows.length+2),totalCredits=rows.reduce((sum,row)=>sum+row.credit,0),totalDebits=rows.reduce((sum,row)=>sum+row.debit,0);
  const opening=rows.reduce((sum,row)=>sum+row.opening,0),closing=rows.reduce((sum,row)=>sum+row.closing,0),calculatedClosing=rows.reduce((sum,row)=>sum+row.calculatedClosing,0),balanceVariance=closing-calculatedClosing;
  const credits=rows.filter(row=>row.credit>0).length,debits=rows.filter(row=>row.debit>0).length;
  const dated=rows.filter(row=>row.dateValue).sort((a,b)=>(a.dateValue?.getTime()||0)-(b.dateValue?.getTime()||0));
  const period=dated.length?`${displayDate(dated[0].dateValue,dated[0].date)} → ${displayDate(dated.at(-1)?.dateValue||null,dated.at(-1)?.date||"")}`:"Not detected";
  const pages=jobs.reduce((sum,job)=>sum+job.pages,0),scanned=jobs.reduce((sum,job)=>sum+(job.scannedPages||0),0);
  const title=jobs.length===1?jobs[0].name:`${jobs.length} selected statements`,banks=[...new Set(jobs.map(job=>job.bank))].join(", ");
  const company=identity.legalName||identity.companyName||"LedgerLift workspace",identityLine=[company,identity.gstin?`GSTIN ${identity.gstin}`:""].filter(Boolean).join(" · ");
  const rowsXml=[
    rowXml(1,textCell("B1","BANK STATEMENT — PDF TO EXCEL",1),24),rowXml(2,textCell("B2",title,2),20),rowXml(3,textCell("B3",`${banks} — Prepared for ${identityLine}`,3),18),
    rowXml(5,textCell("B5","  Account Details",4),18),rowXml(6,textCell("B6","Statements",5)+numberCell("C6",jobs.length,30)),
    rowXml(7,textCell("B7","Bank",6)+textCell("C7",banks,6)),rowXml(8,textCell("B8","Export Scope",5)+textCell("C8",jobs.map(job=>job.name).join("; "),5),28),
    rowXml(9,textCell("B9","Generated On",6)+textCell("C9",new Date().toLocaleDateString("en-GB"),6)),rowXml(10,textCell("B10","Declared Period",5)+textCell("C10",jobs.map(job=>job.period).join("; "),5)),
    rowXml(11,textCell("B11","  Financial Summary",4),18),
    rowXml(12,textCell("B12","Opening Balance (₹)",5)+formulaCell("C12",`SUM('Transactions'!$N$3:$N$${last})`,opening,7)),
    rowXml(13,textCell("B13","Total Credits (₹)",6)+formulaCell("C13",`SUM('Transactions'!$G$3:$G$${last})`,totalCredits,31)),
    rowXml(14,textCell("B14","Total Debits (₹)",5)+formulaCell("C14",`SUM('Transactions'!$F$3:$F$${last})`,totalDebits,9)),
    rowXml(15,textCell("B15","Net Cash Flow (₹)",6)+formulaCell("C15","C13-C14",totalCredits-totalDebits,totalCredits-totalDebits>=0?31:32)),
    rowXml(16,textCell("B16","Extracted Closing Balance (₹)",5)+formulaCell("C16",`SUM('Transactions'!$O$3:$O$${last})`,closing,7)),
    rowXml(17,textCell("B17","Calculated Closing Balance (₹)",6)+formulaCell("C17",`SUM('Transactions'!$P$3:$P$${last})`,calculatedClosing,7)),
    rowXml(18,textCell("B18","Balance Difference (₹)",5)+formulaCell("C18","C16-C17",balanceVariance,Math.abs(balanceVariance)<=0.01?31:32)),
    rowXml(19,textCell("B19","Verification Status",6)+formulaTextCell("C19",`IF(ABS(C18)<=0.01,"MATCH","CHECK")`,Math.abs(balanceVariance)<=0.01?"MATCH":"CHECK",Math.abs(balanceVariance)<=0.01?18:19)),
    rowXml(21,textCell("B21","  Transaction Statistics",4),18),rowXml(22,textCell("B22","Total Transactions",6)+formulaCell("C22",`COUNTA('Transactions'!$E$3:$E$${last})`,rows.length,30)),
    rowXml(23,textCell("B23","Credit Transactions",5)+formulaCell("C23",`COUNTIF('Transactions'!$L$3:$L$${last},\"CR\")`,credits,29)),
    rowXml(24,textCell("B24","Debit Transactions",6)+formulaCell("C24",`COUNTIF('Transactions'!$L$3:$L$${last},\"DR\")`,debits,30)),
    rowXml(25,textCell("B25","Statement Period",5)+formulaTextCell("C25",`IFERROR(TEXT(MIN('Transactions'!$C$3:$C$${last}),"dd-mm-yyyy")&" → "&TEXT(MAX('Transactions'!$C$3:$C$${last}),"dd-mm-yyyy"),"Not detected")`,period,5)),rowXml(26,textCell("B26","Pages Processed",6)+textCell("C26",`${pages-scanned} / ${pages}`,6)),
    rowXml(28,textCell("B28","  Workbook Credits",4),18),rowXml(29,textCell("B29","Exported By",5)+textCell("C29",identity.exportedBy||"LedgerLift user",5)),rowXml(30,textCell("B30","Reviewed By",6)+textCell("C30",identity.reviewedBy||"Not specified",6)),
    rowXml(32,textCell("B32",`⚠  ${identity.exportFooter?`${identity.exportFooter} · `:""}Extracted balances are preserved from the PDF; calculated balances and differences are verification aids`,10),18)
  ].join("");
  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><tabColor rgb="FF01696F"/></sheetPr><dimension ref="B1:C32"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="3" customWidth="1"/><col min="2" max="2" width="31" customWidth="1"/><col min="3" max="3" width="54" customWidth="1"/></cols><sheetData>${rowsXml}</sheetData><mergeCells count="7"><mergeCell ref="B1:C1"/><mergeCell ref="B2:C2"/><mergeCell ref="B3:C3"/><mergeCell ref="B5:C5"/><mergeCell ref="B11:C11"/><mergeCell ref="B21:C21"/><mergeCell ref="B28:C28"/></mergeCells><pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.2" footer="0.2"/></worksheet>`;
}

function transactionsSheet(rows:PreparedRow[]){
  const title=rows.length?`Bank Statement  ·  ${[...new Set(rows.map(row=>row.statement))].join("; ")}`:"Bank Statement";
  const header=["Statement","Page","Date","Cheque No.","Description","Debit (₹)","Credit (₹)","Extracted Balance (₹)","Calculated Balance (₹)","Difference (₹)","Balance Check","Type"];
  const totalRow=rows.length+3,lastData=totalRow-1,totalCredits=rows.reduce((sum,row)=>sum+row.credit,0),totalDebits=rows.reduce((sum,row)=>sum+row.debit,0),closing=rows.reduce((sum,row)=>sum+row.closing,0),calculatedClosing=rows.reduce((sum,row)=>sum+row.calculatedClosing,0),balanceVariance=closing-calculatedClosing;
  const sheetRows=[rowXml(1,textCell("A1",title,4),19),rowXml(2,header.map((value,index)=>textCell(ref(index+1,2),value,12)).join(""),20)];
  rows.forEach((item,index)=>{
    const row=index+3,alt=index%2===0,dateStyle=alt?27:28,baseStyle=alt?13:14,isCredit=item.credit>0,isDebit=item.debit>0;
    const cells=[textCell(`A${row}`,item.statement,baseStyle),numberCell(`B${row}`,item.page,alt?29:30),item.dateSerial!==null?numberCell(`C${row}`,item.dateSerial,dateStyle):textCell(`C${row}`,item.date,dateStyle),textCell(`D${row}`,item.ref||"",baseStyle),textCell(`E${row}`,item.narration,baseStyle)];
    cells.push(isDebit?numberCell(`F${row}`,item.debit,15):blankCell(`F${row}`,baseStyle));
    cells.push(isCredit?numberCell(`G${row}`,item.credit,16):blankCell(`G${row}`,baseStyle));
    cells.push(
      numberCell(`H${row}`,item.balance,17),
      formulaCell(`I${row}`,item.statementStart?`N${row}+N(G${row})-N(F${row})`:`I${row-1}+N(G${row})-N(F${row})`,item.calculatedBalance,17),
      formulaCell(`J${row}`,`H${row}-I${row}`,item.variance,Math.abs(item.variance)<=0.01?31:32),
      formulaTextCell(`K${row}`,`IF(ABS(J${row})<=0.01,"MATCH","CHECK")`,Math.abs(item.variance)<=0.01?"MATCH":"CHECK",Math.abs(item.variance)<=0.01?18:19),
      formulaTextCell(`L${row}`,`IF(G${row}>0,"CR",IF(F${row}>0,"DR",""))`,isCredit?"CR":isDebit?"DR":"",isCredit?18:isDebit?19:baseStyle),
      formulaTextCell(`M${row}`,`IF(C${row}="","Undated",TEXT(C${row},"mmm yyyy"))`,item.month,0),
      item.statementStart?numberCell(`N${row}`,item.opening,0):blankCell(`N${row}`,0),
      formulaCell(`O${row}`,index===rows.length-1?`H${row}`:`IF(A${row}<>A${row+1},H${row},0)`,item.closing,0),
      formulaCell(`P${row}`,index===rows.length-1?`I${row}`:`IF(A${row}<>A${row+1},I${row},0)`,item.calculatedClosing,0),
      formulaCell(`Q${row}`,`IF(F${row}>0,RANK(F${row},$F$3:$F$${lastData},0)+COUNTIF($F$3:F${row},F${row})-1,"")`,item.debitRank,0),
      formulaCell(`R${row}`,`IF(G${row}>0,RANK(G${row},$G$3:$G$${lastData},0)+COUNTIF($G$3:G${row},G${row})-1,"")`,item.creditRank,0)
    );
    sheetRows.push(rowXml(row,cells.join(""),18));
  });
  sheetRows.push(rowXml(totalRow,textCell(`A${totalRow}`,"TOTAL",20)+formulaTextCell(`E${totalRow}`,`"TOTAL  ("&COUNTA(E3:E${lastData})&" transactions)"`,`TOTAL  (${rows.length} transactions)`,20)+formulaCell(`F${totalRow}`,`SUM(F3:F${lastData})`,totalDebits,20)+formulaCell(`G${totalRow}`,`SUM(G3:G${lastData})`,totalCredits,20)+formulaCell(`H${totalRow}`,`SUM(O3:O${lastData})`,closing,20)+formulaCell(`I${totalRow}`,`SUM(P3:P${lastData})`,calculatedClosing,20)+formulaCell(`J${totalRow}`,`H${totalRow}-I${totalRow}`,balanceVariance,20)+formulaTextCell(`K${totalRow}`,`IF(ABS(J${totalRow})<=0.01,"MATCH","CHECK")`,Math.abs(balanceVariance)<=0.01?"MATCH":"CHECK",20),20));
  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><tabColor rgb="FF0C4E54"/></sheetPr><dimension ref="A1:R${totalRow}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/><selection pane="topLeft" activeCell="A1" sqref="A1"/><selection pane="bottomLeft" activeCell="A3" sqref="A3"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="8" customWidth="1"/><col min="3" max="3" width="13" customWidth="1"/><col min="4" max="4" width="18" customWidth="1"/><col min="5" max="5" width="60" customWidth="1"/><col min="6" max="10" width="17" customWidth="1"/><col min="11" max="12" width="14" customWidth="1"/><col min="13" max="18" width="14" hidden="1" customWidth="1"/></cols><sheetData>${sheetRows.join("")}</sheetData><autoFilter ref="A2:L${Math.max(2,lastData)}"/><mergeCells count="1"><mergeCell ref="A1:L1"/></mergeCells><pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>`;
}

function monthlyData(rows:PreparedRow[]){
  const map=new Map<string,{label:string;sort:number;credits:number;debits:number;count:number}>();
  const dated=rows.filter(row=>row.dateValue).sort((a,b)=>(a.dateValue?.getTime()||0)-(b.dateValue?.getTime()||0));
  if(dated.length){
    const first=dated[0].dateValue as Date,last=dated.at(-1)?.dateValue as Date;
    for(let year=first.getUTCFullYear(),month=first.getUTCMonth(),sort=year*12+month;sort<=last.getUTCFullYear()*12+last.getUTCMonth();sort++,month++){
      const date=new Date(Date.UTC(year+Math.floor(month/12),month%12,1)),label=monthLabel(date);map.set(label,{label,sort,credits:0,debits:0,count:0});
    }
  }
  for(const row of rows){const sort=row.dateValue?row.dateValue.getUTCFullYear()*12+row.dateValue.getUTCMonth():999999,current=map.get(row.month)||{label:row.month,sort,credits:0,debits:0,count:0};current.credits+=row.credit;current.debits+=row.debit;current.count++;map.set(row.month,current);}
  return [...map.values()].sort((a,b)=>a.sort-b.sort);
}
function monthlySheet(rows:PreparedRow[],monthly:ReturnType<typeof monthlyData>){
  const lastTx=Math.max(3,rows.length+2),sheetRows=[rowXml(1,textCell("B1","Monthly Credit / Debit Analysis",11)+textCell("H1","Transaction Type Pivot Table",11),24),rowXml(2,["Month","Credits (₹)","Debits (₹)","Net Flow (₹)","Transactions"].map((value,index)=>textCell(ref(index+2,2),value,12)).join("")+["Type","Amount (₹)","Transactions"].map((value,index)=>textCell(ref(index+8,2),value,12)).join(""),20)];
  monthly.forEach((item,index)=>{const row=index+3,alt=index%2===1,labelStyle=alt?14:13,positive=alt?31:8,negative=alt?32:9,countStyle=alt?30:29,monthCell=item.label==="Undated"?textCell(`B${row}`,item.label,labelStyle):formulaTextCell(`B${row}`,`IFERROR(TEXT(DATE(YEAR(MIN('Transactions'!$C$3:$C$${lastTx})),MONTH(MIN('Transactions'!$C$3:$C$${lastTx}))+${index},1),"mmm yyyy"),"Undated")`,item.label,labelStyle);sheetRows.push(rowXml(row,monthCell+formulaCell(`C${row}`,`SUMIF('Transactions'!$M$3:$M$${lastTx},B${row},'Transactions'!$G$3:$G$${lastTx})`,item.credits,positive)+formulaCell(`D${row}`,`SUMIF('Transactions'!$M$3:$M$${lastTx},B${row},'Transactions'!$F$3:$F$${lastTx})`,item.debits,negative)+formulaCell(`E${row}`,`C${row}-D${row}`,item.credits-item.debits,item.credits-item.debits>=0?positive:negative)+formulaCell(`F${row}`,`COUNTIF('Transactions'!$M$3:$M$${lastTx},B${row})`,item.count,countStyle),18));});
  const totalRow=monthly.length+3,totalCredits=rows.reduce((sum,row)=>sum+row.credit,0),totalDebits=rows.reduce((sum,row)=>sum+row.debit,0);
  sheetRows.push(rowXml(totalRow,textCell(`B${totalRow}`,"TOTAL",20)+formulaCell(`C${totalRow}`,`SUM(C3:C${totalRow-1})`,totalCredits,20)+formulaCell(`D${totalRow}`,`SUM(D3:D${totalRow-1})`,totalDebits,20)+formulaCell(`E${totalRow}`,`SUM(E3:E${totalRow-1})`,totalCredits-totalDebits,20)+formulaCell(`F${totalRow}`,`SUM(F3:F${totalRow-1})`,rows.length,20),20));
  const credits=rows.filter(row=>row.credit>0),debits=rows.filter(row=>row.debit>0);
  sheetRows.push(rowXml(3,textCell("H3","Credit",23)+formulaCell("I3",`SUMIF('Transactions'!$L$3:$L$${lastTx},\"CR\",'Transactions'!$G$3:$G$${lastTx})`,totalCredits,24)+formulaCell("J3",`COUNTIF('Transactions'!$L$3:$L$${lastTx},\"CR\")`,credits.length,29),18));
  sheetRows.push(rowXml(4,textCell("H4","Debit",25)+formulaCell("I4",`SUMIF('Transactions'!$L$3:$L$${lastTx},\"DR\",'Transactions'!$F$3:$F$${lastTx})`,totalDebits,26)+formulaCell("J4",`COUNTIF('Transactions'!$L$3:$L$${lastTx},\"DR\")`,debits.length,30),18));
  sheetRows.push(rowXml(5,textCell("H5","TOTAL",20)+formulaCell("I5","SUM(I3:I4)",totalCredits+totalDebits,20)+formulaCell("J5","SUM(J3:J4)",credits.length+debits.length,20),20));
  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><tabColor rgb="FF01696F"/></sheetPr><dimension ref="B1:O24"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols><col min="1" max="1" width="3" customWidth="1"/><col min="2" max="2" width="14" customWidth="1"/><col min="3" max="5" width="18" customWidth="1"/><col min="6" max="6" width="12" customWidth="1"/><col min="7" max="7" width="3" customWidth="1"/><col min="8" max="8" width="14" customWidth="1"/><col min="9" max="9" width="18" customWidth="1"/><col min="10" max="10" width="14" customWidth="1"/></cols><sheetData>${sheetRows.join("")}</sheetData><mergeCells count="2"><mergeCell ref="B1:F1"/><mergeCell ref="H1:J1"/></mergeCells><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><drawing r:id="rId1"/></worksheet>`;
}

function topTransactionsSheet(rows:PreparedRow[]){
  const credits=[...rows].filter(row=>row.credit>0).sort((a,b)=>b.credit-a.credit),debits=[...rows].filter(row=>row.debit>0).sort((a,b)=>b.debit-a.debit),lastTx=Math.max(3,rows.length+2),sheetRows=[rowXml(1,textCell("B1","Top 20 Transactions by Amount",11),24),rowXml(2,textCell("B2","▲  Top 20 Credit Transactions",21),20),rowXml(3,["Date","Page","Description","Amount (₹)","Type"].map((value,index)=>textCell(ref(index+2,3),value,12)).join(""),20)];
  const linkedCell=(cell:string,column:string,rankColumn:"Q"|"R",rank:number,cached:string|number,style:number)=>{
    const formula=`IFERROR(INDEX('Transactions'!$${column}$3:$${column}$${lastTx},MATCH(${rank},'Transactions'!$${rankColumn}$3:$${rankColumn}$${lastTx},0)),"")`;
    return typeof cached==="number"?formulaCell(cell,formula,cached,style):formulaTextCell(cell,formula,cached,style);
  };
  for(let index=0;index<20;index++){
    const row=index+4,item=credits[index],style=index%2===0?23:14,dateStyle=index%2===0?27:28;
    sheetRows.push(rowXml(row,linkedCell(`B${row}`,"C","R",index+1,item?.dateSerial??item?.date??"",dateStyle)+linkedCell(`C${row}`,"B","R",index+1,item?.page??"",style)+linkedCell(`D${row}`,"E","R",index+1,item?.narration??"",style)+linkedCell(`E${row}`,"G","R",index+1,item?.credit??"",24)+formulaTextCell(`F${row}`,`IF(E${row}="","","CR")`,item?"CR":"",18),18));
  }
  const debitSection=25,debitHeader=26;
  sheetRows.push(rowXml(debitSection,textCell(`B${debitSection}`,"▼  Top 20 Debit Transactions",22),20),rowXml(debitHeader,["Date","Page","Description","Amount (₹)","Type"].map((value,index)=>textCell(ref(index+2,debitHeader),value,12)).join(""),20));
  for(let index=0;index<20;index++){
    const row=debitHeader+index+1,item=debits[index],style=index%2===0?25:14,dateStyle=index%2===0?27:28;
    sheetRows.push(rowXml(row,linkedCell(`B${row}`,"C","Q",index+1,item?.dateSerial??item?.date??"",dateStyle)+linkedCell(`C${row}`,"B","Q",index+1,item?.page??"",style)+linkedCell(`D${row}`,"E","Q",index+1,item?.narration??"",style)+linkedCell(`E${row}`,"F","Q",index+1,item?.debit??"",26)+formulaTextCell(`F${row}`,`IF(E${row}="","","DR")`,item?"DR":"",19),18));
  }
  const last=debitHeader+20;
  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><tabColor rgb="FF01696F"/></sheetPr><dimension ref="B1:F${last}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="3" topLeftCell="B4" activePane="bottomLeft" state="frozen"/><selection pane="topLeft" activeCell="B1" sqref="B1"/><selection pane="bottomLeft" activeCell="B4" sqref="B4"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols><col min="1" max="1" width="3" customWidth="1"/><col min="2" max="2" width="13" customWidth="1"/><col min="3" max="3" width="8" customWidth="1"/><col min="4" max="4" width="60" customWidth="1"/><col min="5" max="5" width="18" customWidth="1"/><col min="6" max="6" width="8" customWidth="1"/></cols><sheetData>${sheetRows.join("")}</sheetData><mergeCells count="3"><mergeCell ref="B1:F1"/><mergeCell ref="B2:F2"/><mergeCell ref="B${debitSection}:F${debitSection}"/></mergeCells><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/></worksheet>`;
}

function patternSheet(rows:PreparedRow[],definition:ReturnType<typeof analyzeTransactionPatterns>[number]){
  const matches=definition.matches.map(match=>({match,row:rows[match.index]})).filter(item=>Boolean(item.row));
  const title=definition.name,header=["Statement","Page","Date","Cheque / Ref","Description","Debit (₹)","Credit (₹)","Balance (₹)","Detection basis"];
  const sheetRows=[rowXml(1,textCell("A1",title,11),24),rowXml(2,header.map((value,index)=>textCell(ref(index+1,2),value,12)).join(""),20)];
  matches.forEach(({match,row:item},index)=>{
    const row=index+3,source=item.sourceExcelRow,alt=index%2===0,baseStyle=alt?13:14,dateStyle=alt?27:28;
    sheetRows.push(rowXml(row,[
      formulaTextCell(`A${row}`,`'Transactions'!A${source}`,item.statement,baseStyle),
      formulaCell(`B${row}`,`'Transactions'!B${source}`,item.page,alt?29:30),
      item.dateSerial!==null?formulaCell(`C${row}`,`'Transactions'!C${source}`,item.dateSerial,dateStyle):formulaTextCell(`C${row}`,`'Transactions'!C${source}`,item.date,dateStyle),
      formulaTextCell(`D${row}`,`IF('Transactions'!D${source}="","",'Transactions'!D${source})`,item.ref||"",baseStyle),
      formulaTextCell(`E${row}`,`'Transactions'!E${source}`,item.narration,baseStyle),
      formulaCell(`F${row}`,`N('Transactions'!F${source})`,item.debit,item.debit>0?15:baseStyle),
      formulaCell(`G${row}`,`N('Transactions'!G${source})`,item.credit,item.credit>0?16:baseStyle),
      formulaCell(`H${row}`,`'Transactions'!H${source}`,item.balance,17),
      textCell(`I${row}`,[match.group,match.reason].filter(Boolean).join(" · "),baseStyle),
    ].join(""),18));
  });
  const last=Math.max(2,matches.length+2);
  if(!matches.length)sheetRows.push(rowXml(3,textCell("A3","No matching transactions were detected when this workbook was generated.",10),23));
  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><tabColor rgb="FF5F8D91"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:I${Math.max(3,last)}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="16"/><cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="8" customWidth="1"/><col min="3" max="3" width="13" customWidth="1"/><col min="4" max="4" width="18" customWidth="1"/><col min="5" max="5" width="55" customWidth="1"/><col min="6" max="8" width="17" customWidth="1"/><col min="9" max="9" width="50" customWidth="1"/></cols><sheetData>${sheetRows.join("")}</sheetData><autoFilter ref="A2:I${last}"/><mergeCells count="1"><mergeCell ref="A1:I1"/></mergeCells><pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

function cachePoints(values:(string|number)[],kind:"str"|"num"){
  const points=values.map((value,index)=>`<c:pt idx="${index}"><c:v>${esc(String(value))}</c:v></c:pt>`).join("");
  return `<c:${kind}Cache><c:ptCount val="${values.length}"/>${points}</c:${kind}Cache>`;
}
function columnChart(monthly:ReturnType<typeof monthlyData>){
  const last=monthly.length+2,labels=monthly.map(item=>item.label),credits=monthly.map(item=>item.credits),debits=monthly.map(item=>item.debits);
  const series=(index:number,name:string,col:string,color:string,values:number[])=>`<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx><c:v>${name}</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr><c:cat><c:strRef><c:f>'Monthly Analysis'!$B$3:$B$${last}</c:f>${cachePoints(labels,"str")}</c:strRef></c:cat><c:val><c:numRef><c:f>'Monthly Analysis'!$${col}$3:$${col}$${last}</c:f>${cachePoints(values,"num")}</c:numRef></c:val></c:ser>`;
  return `${XML_HEADER}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:style val="10"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-IN" sz="1400"/><a:t>Monthly Credits vs Debits</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${series(0,"Credits","C","1A7A40",credits)}${series(1,"Debits","D","C0392B",debits)}<c:gapWidth val="120"/><c:axId val="10"/><c:axId val="100"/></c:barChart><c:catAx><c:axId val="10"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="100"/><c:crosses val="autoZero"/></c:catAx><c:valAx><c:axId val="100"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:majorGridlines/><c:numFmt formatCode="₹#,##0" sourceLinked="0"/><c:tickLblPos val="nextTo"/><c:crossAx val="10"/><c:crosses val="autoZero"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}
function lineChart(monthly:ReturnType<typeof monthlyData>){
  const last=monthly.length+2,labels=monthly.map(item=>item.label),net=monthly.map(item=>item.credits-item.debits);
  return `${XML_HEADER}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:style val="10"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-IN" sz="1400"/><a:t>Monthly Net Cash Flow</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/><c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>Net Flow</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="01696F"/></a:solidFill><a:ln w="28575"><a:solidFill><a:srgbClr val="01696F"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker><c:cat><c:strRef><c:f>'Monthly Analysis'!$B$3:$B$${last}</c:f>${cachePoints(labels,"str")}</c:strRef></c:cat><c:val><c:numRef><c:f>'Monthly Analysis'!$E$3:$E$${last}</c:f>${cachePoints(net,"num")}</c:numRef></c:val></c:ser><c:axId val="20"/><c:axId val="200"/></c:lineChart><c:catAx><c:axId val="20"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="200"/><c:crosses val="autoZero"/></c:catAx><c:valAx><c:axId val="200"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:majorGridlines/><c:numFmt formatCode="₹#,##0" sourceLinked="0"/><c:tickLblPos val="nextTo"/><c:crossAx val="20"/><c:crosses val="autoZero"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

const drawingXml=`${XML_HEADER}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>7</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>7</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>24</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Monthly Credits vs Debits"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor><xdr:twoCellAnchor><xdr:from><xdr:col>8</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>7</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>14</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>24</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="3" name="Monthly Net Cash Flow"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId2"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;

export function buildExcelWorkbook(jobs:ExcelJob[],identity:ExcelIdentity={},options:ExcelExportOptions={}){
  const rows=prepareRows(jobs),monthly=monthlyData(rows),now=new Date().toISOString();
  const patternDefinitions=analyzeTransactionPatterns(rows),selected=new Set(options.analysisSheets||[]);
  const extraDefinitions=patternDefinitions.filter(definition=>selected.has(definition.id));
  const sheetNames=["Summary","Transactions","Monthly Analysis","Top Transactions",...extraDefinitions.map(definition=>definition.name)].map(name=>name.slice(0,31));
  const contentTypes=`${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${sheetNames.map((_,index)=>`<Override PartName="/xl/worksheets/sheet${index+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/xl/charts/chart2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels=`${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const workbook=`${XML_HEADER}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="26000" windowHeight="15000"/></bookViews><sheets>${sheetNames.map((name,index)=>`<sheet name="${esc(name)}" sheetId="${index+1}" r:id="rId${index+1}"/>`).join("")}</sheets><calcPr calcId="191029" calcMode="auto" calcOnSave="1" fullCalcOnLoad="1" forceFullCalc="1"/></workbook>`;
  const workbookRels=`${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetNames.map((_,index)=>`<Relationship Id="rId${index+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index+1}.xml"/>`).join("")}<Relationship Id="rId${sheetNames.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${sheetNames.length+2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>`;
  const themeFill='<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const themeLine='<a:ln w="6350" cap="flat" cmpd="sng" algn="ctr"><a:prstDash val="solid"/><a:miter/></a:ln>';
  const themeEffect='<a:effectStyle><a:effectLst/></a:effectStyle>';
  const theme=`${XML_HEADER}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="LedgerLift"><a:themeElements><a:clrScheme name="LedgerLift"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="0C4E54"/></a:dk2><a:lt2><a:srgbClr val="EDF7F8"/></a:lt2><a:accent1><a:srgbClr val="01696F"/></a:accent1><a:accent2><a:srgbClr val="1A7A40"/></a:accent2><a:accent3><a:srgbClr val="C0392B"/></a:accent3><a:accent4><a:srgbClr val="C8D6D7"/></a:accent4><a:accent5><a:srgbClr val="5F8D91"/></a:accent5><a:accent6><a:srgbClr val="96B8BA"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Calibri"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="LedgerLift"><a:fillStyleLst>${themeFill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${themeLine.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${themeEffect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${themeFill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  const drawingRels=`${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart2.xml"/></Relationships>`;
  const sheet3Rels=`${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>`;
  const creator=identity.legalName||identity.companyName||"LedgerLift";
  const core=`${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>${esc(creator)}</dc:creator><cp:lastModifiedBy>${esc(creator)}</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  const app=`${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>LedgerLift</Application><DocSecurity>0</DocSecurity><ScaleCrop>false</ScaleCrop><HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>${sheetNames.length}</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size="${sheetNames.length}" baseType="lpstr">${sheetNames.map(name=>`<vt:lpstr>${esc(name)}</vt:lpstr>`).join("")}</vt:vector></TitlesOfParts></Properties>`;
  const files:Record<string,Uint8Array>={
    "[Content_Types].xml":strToU8(contentTypes),"_rels/.rels":strToU8(rootRels),"docProps/core.xml":strToU8(core),"docProps/app.xml":strToU8(app),
    "xl/workbook.xml":strToU8(workbook),"xl/_rels/workbook.xml.rels":strToU8(workbookRels),"xl/styles.xml":strToU8(stylesXml()),"xl/theme/theme1.xml":strToU8(theme),
    "xl/worksheets/sheet1.xml":strToU8(summarySheet(jobs,rows,identity)),"xl/worksheets/sheet2.xml":strToU8(transactionsSheet(rows)),"xl/worksheets/sheet3.xml":strToU8(monthlySheet(rows,monthly)),"xl/worksheets/sheet4.xml":strToU8(topTransactionsSheet(rows)),
    "xl/worksheets/_rels/sheet3.xml.rels":strToU8(sheet3Rels),"xl/drawings/drawing1.xml":strToU8(drawingXml),"xl/drawings/_rels/drawing1.xml.rels":strToU8(drawingRels),
    "xl/charts/chart1.xml":strToU8(columnChart(monthly)),"xl/charts/chart2.xml":strToU8(lineChart(monthly))
  };
  extraDefinitions.forEach((definition,index)=>{files[`xl/worksheets/sheet${index+5}.xml`]=strToU8(patternSheet(rows,definition));});
  return zipSync(files,{level:6});
}
