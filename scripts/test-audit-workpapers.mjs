import assert from "node:assert/strict";
import {strFromU8,strToU8,unzipSync,zipSync} from "fflate";
import {
  analyzeAuditMappings,
  buildAuditWorkbook,
  gstinCheckDigit,
  gstinValidationStatus,
  isValidGstin,
  parseAuditWorkbook,
  processAuditMappings,
  unresolvedMappings,
} from "../app/audit-workpapers.ts";

const xmlHeader='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const escapeXml=value=>String(value).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const letters=index=>{let value=index+1,out="";while(value){value--;out=String.fromCharCode(65+value%26)+out;value=Math.floor(value/26);}return out;};
const cell=(value,column,row)=>{
  const ref=`${letters(column)}${row}`;
  if(value===null)return `<c r="${ref}"/>`;
  if(typeof value==="number")return `<c r="${ref}"><v>${value}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
};
const sheetXml=rows=>`${xmlHeader}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${letters(Math.max(...rows.map(row=>row.length))-1)}${rows.length}"/><sheetData>${rows.map((values,index)=>`<row r="${index+1}">${values.map((value,column)=>cell(value,column,index+1)).join("")}</row>`).join("")}</sheetData></worksheet>`;
function workbookBytes(sheets){
  const files={
    "[Content_Types].xml":strToU8(`${xmlHeader}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_,index)=>`<Override PartName="/xl/worksheets/sheet${index+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`),
    "_rels/.rels":strToU8(`${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml":strToU8(`${xmlHeader}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet,index)=>`<sheet name="${escapeXml(sheet.name)}" sheetId="${index+1}" r:id="rId${index+1}"/>`).join("")}</sheets></workbook>`),
    "xl/_rels/workbook.xml.rels":strToU8(`${xmlHeader}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,index)=>`<Relationship Id="rId${index+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index+1}.xml"/>`).join("")}</Relationships>`),
  };
  sheets.forEach((sheet,index)=>{files[`xl/worksheets/sheet${index+1}.xml`]=strToU8(sheetXml(sheet.rows));});
  return zipSync(files);
}

assert.equal(isValidGstin("37AAKCV1885F1ZX"),true,"usual 15-character GSTIN must classify as B2B");
assert.equal(gstinCheckDigit("37AAKCV1885F1ZX"),"X","GSTIN check digit must use the Mod-36 calculation");
assert.equal(gstinValidationStatus("37AAKCV1885F1ZA"),"INVALID CHECKSUM");
assert.equal(isValidGstin("B2C"),false,"B2C marker must not classify as a GSTIN");
assert.equal(isValidGstin("37AAKCV1885F1X"),false,"short GSTIN-like text must remain B2C/review data");

const templateBytes=workbookBytes([
  {name:"B2B",rows:[["GSTIN/UIN of Recipient","Receiver Name","Invoice Number","Invoice date","Invoice Value","Rate","Taxable Value","HSN","Total Quantity","Integrated Tax Amount","Central Tax Amount","State/UT Tax Amount"]]},
  {name:"B2C HSN",rows:[["HSN","Total Quantity","Total Value","Taxable Value","Rate","Integrated Tax Amount","Central Tax Amount","State/UT Tax Amount"]]},
]);
const sourceBytes=workbookBytes([{name:"TRACTOR SALE",rows:[
  ["Date","Particulars","Model","HSN code","GST Nos","Invoice NO","TAXABLE VALUE","IGST","CGST @ 2.50%","SGST @ 2.50%","INVOICE VALUE","Credit Note","As Per TR Invoice"],
  [46175,"Registered customer","Tractor A","87019200","37AAKCV1885F1ZX","INV-B2B",1000,null,25,25,1050,null,null],
  [46176,"Retail customer","Tractor B","87019200","B2C","INV-B2C",2000,null,50,50,2100,null,null],
]}]);
const template=parseAuditWorkbook(templateBytes,"template.xlsx");
const source=parseAuditWorkbook(sourceBytes,"branch.xlsx",0);
const parsedRawRow=source.sheets[0].rows[0].cells;
assert.equal(parsedRawRow[6],1000,"a blank self-closing IGST cell must not shift taxable value");
assert.equal(parsedRawRow[7],null,"blank IGST must remain blank");
assert.equal(parsedRawRow[8],25,"CGST must remain in its original column after a blank IGST cell");

const analysis=analyzeAuditMappings(template,[source]);
assert.equal(unresolvedMappings(analysis.mappings).length,0,"known GST template headers should auto-map without unresolved fields");
const processed=processAuditMappings(analysis);
const b2b=processed.targets.find(target=>target.target.name==="B2B");
const b2c=processed.targets.find(target=>target.target.name==="B2C HSN");
assert.equal(b2b?.rows.length,1,"only the valid GSTIN tractor row must enter B2B");
assert.equal(b2c?.rows.length,1,"the non-GSTIN tractor row must enter B2C HSN");
assert.equal(b2b?.rows[0][6].value,1000,"B2B taxable value must be preserved");
assert.equal(b2b?.rows[0][9].value,0,"blank IGST must normalize to zero");
assert.equal(b2b?.rows[0][10].value,25,"B2B CGST must remain aligned");
assert.equal(b2c?.rows[0][1].value,1,"tractor quantity must derive to one for B2C HSN aggregation");
assert.equal(b2c?.rows[0][3].value,2000,"B2C taxable value must be preserved");

const fallbackSource=parseAuditWorkbook(workbookBytes([{name:"All Vouchers",rows:[
  ["Date","BR VNo","Account","GSTIN","Product","HSN","Quantity","Rate","Taxable Value","GST Rate","CGST %","CGST Amt","SGST %","SGST Amt","IGST %","IGST Amt","Labour Amount","Taxable Value","GST Rate","CGST %","CGST Amt","SGST %","SGST Amt","IGST %","IGST Amt","Spares Amount","Total Amount","Return Amt","NET Amount"],
  [46177,"SIR-BR-1","Cash Account",null,"PART-1","84212300",1,118,null,null,0,null,0,null,0,null,null,100,"GST 18%",9,9,9,9,18,null,118,118,null,118],
]}]),"unorganized-branch.xls",0);
const fallbackAnalysis=analyzeAuditMappings(template,[fallbackSource]);
assert.equal(fallbackAnalysis.groups.find(group=>group.id==="b2c-spares")?.occurrences.length,1,"an unorganized all-vouchers branch sheet must be inferred from its values instead of silently omitted");
assert.equal(unresolvedMappings(fallbackAnalysis.mappings).length,0);
const fallbackProcessed=processAuditMappings(fallbackAnalysis),fallbackB2c=fallbackProcessed.targets.find(target=>target.target.name==="B2C HSN");
assert.equal(fallbackB2c?.rows.length,1);
assert.equal(fallbackB2c?.rows[0][3].value,100);

const duplicateHeaders=["GSTIN","Account","BR VNo","Date","Total Amount","GST Rate","Taxable Value","HSN","Quantity","IGST Amt","CGST Amt","SGST Amt"];
const duplicateA=parseAuditWorkbook(workbookBytes([{name:"B2B SPARES",rows:[duplicateHeaders,
  ["37AAKCV1885F1ZX","Duplicate customer","INV-DUP",46178,3620,18,1000,"87089900",1,0,90,90],
  ["37AAKCV1885F1ZX","Duplicate customer","INV-DUP",46178,3620,26,500,"87089900",1,0,65,65],
]}]),"branch-a.xlsx",1);
const duplicateB=parseAuditWorkbook(workbookBytes([{name:"B2B SPARES",rows:[duplicateHeaders,
  ["37AAKCV1885F1ZX","Duplicate customer","INV-DUP",46178,3620,18,1000,"87089900",1,0,90,90],
  ["37AAKCV1885F1ZX","Duplicate customer","INV-DUP",46178,3620,26,500,"87089900",1,0,65,65],
]}]),"branch-b.xlsx",2);
const invalidBranch=parseAuditWorkbook(workbookBytes([{name:"B2B LABOUR",rows:[duplicateHeaders,
  ["INVALID-GSTIN","Review customer","INV-REVIEW",46179,118,18,100,"998729",1,0,9,9],
]}]),"branch-review.xlsx",3);
const duplicateAnalysis=analyzeAuditMappings(template,[source,duplicateA,duplicateB,invalidBranch]);
assert.equal(unresolvedMappings(duplicateAnalysis.mappings).length,0,JSON.stringify(unresolvedMappings(duplicateAnalysis.mappings).map(item=>({target:item.targetColumn,group:item.groupLabel,role:item.role}))));
const duplicateProcessed=processAuditMappings(duplicateAnalysis);
const duplicateB2b=duplicateProcessed.targets.find(target=>target.target.name==="B2B");
assert.equal(duplicateB2b?.rows.length,4,"same-rate duplicates across files must consolidate while different GST rates remain separate");
assert.equal(duplicateProcessed.reviewRows,1,"invalid declared-B2B GSTIN must be retained and flagged");
assert.equal(duplicateProcessed.excludedRows,0,"invalid declared-B2B GSTIN must not be excluded");
assert.equal(duplicateProcessed.duplicateSummaries.length,1,"cross-rate duplicate invoice must have one non-posting summary entry");
assert.deepEqual(duplicateProcessed.duplicateSummaries[0].rates,[18,26]);
assert.equal(duplicateProcessed.duplicateSummaries[0].sourceRows,4);
assert.equal(duplicateProcessed.duplicateSummaries[0].detailRows,2);
assert.equal(duplicateProcessed.duplicateSummaries[0].invoiceValue,3620,"repeated invoice value must be retained once");
assert.equal(duplicateProcessed.duplicateSummaries[0].netTotal,3620,"cross-rate taxable and GST values must combine once");

const built=buildAuditWorkbook(templateBytes,duplicateAnalysis);
const archive=unzipSync(built.bytes),workbookXml=strFromU8(archive["xl/workbook.xml"]),b2bXml=strFromU8(archive["xl/worksheets/sheet1.xml"]),worksheetXmls=Object.entries(archive).filter(([path])=>/^xl\/worksheets\/sheet\d+\.xml$/.test(path)).map(([,bytes])=>strFromU8(bytes)),mappingXml=worksheetXmls.find(xml=>xml.includes("Lookup Key")&&xml.includes("Match Confidence"))||"",auditXml=worksheetXmls.find(xml=>xml.includes("Accepted Source Rows")&&xml.includes("Taxable Variance"))||"",duplicateXml=worksheetXmls.find(xml=>xml.includes("Retained Invoice Value")&&xml.includes("Posting Treatment"))||"",formulaXml=worksheetXmls.find(xml=>xml.includes("Expected IGST")&&xml.includes("Expected Checksum"))||"",reviewXml=worksheetXmls.find(xml=>xml.includes("GSTIN Status")&&xml.includes("Review Required"))||"",optionsXml=worksheetXmls.find(xml=>xml.includes("Formula / Lookup Option"))||"";
assert.match(workbookXml,/name="Mapping Audit"/);
assert.match(workbookXml,/name="Header Lookup"/);
assert.match(workbookXml,/name="HSN Rate Master"/);
assert.match(workbookXml,/name="Customer Master"/);
assert.match(workbookXml,/name="Formula Checks"/);
assert.match(workbookXml,/name="Duplicate Summary"/);
assert.match(workbookXml,/name="Data Review"/);
assert.match(workbookXml,/name="Audit Checks"/);
assert.match(workbookXml,/name="Source Order"/);
assert.match(workbookXml,/name="Formula Options"/);
assert.match(workbookXml,/<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"\/>/);
assert.match(b2bXml,/<pane ySplit="1"[^>]*state="frozen"\/>/);
assert.match(b2bXml,/<autoFilter ref="A1:L5"\/>/);
assert.match(b2bXml,/<c r="E2"><f>ROUND\(G2\+J2\+K2\+L2,2\)<\/f>/);
assert.match(mappingXml,/VLOOKUP\(E2,'Header Lookup'!\$A\$2:\$B\$/);
assert.match(mappingXml,/Tractor sales \| GST Nos/);
assert.match(auditXml,/Accepted Source Rows/);
assert.match(auditXml,/Expected Detail Rows/);
assert.match(auditXml,/<f>D2-C2<\/f>/,"audit checks must compare actual rows with expected output rows after aggregation");
assert.match(auditXml,/Taxable Variance/);
assert.match(duplicateXml,/NON-POSTING AUDIT SUMMARY/);
assert.match(duplicateXml,/<f>ROUND\(SUM\(L2:Q2\),2\)<\/f>/);
assert.match(formulaXml,/VLOOKUP\(G2,'HSN Rate Master'/);
assert.match(formulaXml,/COUNTIF\(\$AH\$2:\$AH\$/);
assert.match(formulaXml,/Expected Checksum/);
assert.match(reviewXml,/INVALID FORMAT/);
assert.match(optionsXml,/Invoice value retained once/);
assert.equal(built.processed.excludedRows,0);
assert.equal(built.processed.reviewRows,1);

console.log(JSON.stringify({status:"passed",targets:built.processed.targets.map(target=>({sheet:target.target.name,rows:target.rows.length})),duplicates:built.processed.duplicateSummaries.length,reviewRows:built.processed.reviewRows,formulas:"GST, invoice totals, checksum, classification, master VLOOKUPs, duplicate checks, source-output variance",classification:"declared B2B retained with review; unclassified GSTIN B2B / other B2C"}));
