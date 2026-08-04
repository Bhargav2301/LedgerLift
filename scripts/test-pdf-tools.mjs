import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { buildGeneralTableCsv, buildGeneralTablesCsvArchive } from "../app/general-csv-export.ts";
import { buildGeneralPdfWorkbook } from "../app/general-excel-export.ts";
import { extractGeneralPdf, extractGeneralPdfPage, flagStructuralFragments, mergeContinuousSections, normalizeGeneralPdfSections } from "../app/general-pdf-extractor.ts";
import { detectSensitiveDocument, maskSensitiveValue } from "../app/general-pdf-privacy.ts";
import { validExtractedTables } from "../app/general-pdf-validation.ts";
import { saveEditedPdf } from "../app/pdf-editor.ts";
import { livePdfUtilityIds, parsePageGroups, runPdfUtility } from "../app/pdf-utility-engine.ts";
import { inspectPdfSecurity } from "../app/pdf-security.ts";
import { normalizeRedactionBox } from "../app/pdf-redaction.ts";
import { extractBankStatement, parseStatementPage } from "../app/pdf-extractor.ts";
import { normalizeOcrPageCoordinates, normalizePaddleLayoutResponse } from "../app/ocr-types.ts";
import { classifyPdfDocument } from "../app/pdf-document-routing.ts";

const chunk=(text,x,y,width=Math.max(18,text.length*6))=>({text,x,y,width,height:10});
const pageOne=extractGeneralPdfPage([
  chunk("Invoice",50,700),chunk("Amount",260,700),
  chunk("Consulting",50,660),chunk("12500.00",260,660),
  chunk("Filing",50,620),chunk("2500.00",260,620),
],1);
const pageTwo=extractGeneralPdfPage([
  chunk("Invoice",50,700),chunk("Amount",260,700),
  chunk("Audit",50,660),chunk("9000.00",260,660),
],2);
assert.equal(pageOne.tables.length,1);
assert.deepEqual(pageOne.tables[0].columns,["Invoice","Amount"]);
assert.deepEqual(pageOne.tables[0].rows,[["Consulting","12500.00"],["Filing","2500.00"]]);
assert.deepEqual(
  {family:classifyPdfDocument(pageOne.tables).family,format:classifyPdfDocument(pageOne.tables).primaryFormat},
  {family:"tabular",format:"xlsx"},
  "Repeated table rows should route to Excel",
);
const narrativeRoute=classifyPdfDocument([{
  id:"agreement",page:1,sourcePages:[1],kind:"text",title:"Service Agreement",columns:["Text"],
  rows:[["This agreement is made between the parties. Whereas the parties accept the terms and conditions, each clause remains binding. ".repeat(4)]],
  text:"This agreement is made between the parties. Whereas the parties accept the terms and conditions, each clause remains binding. ".repeat(4),
  confidence:96,reviewRequired:false,
}]);
assert.equal(narrativeRoute.family,"narrative");
assert.equal(narrativeRoute.primaryFormat,"docx","Agreement-style prose should route to Word");

const merged=mergeContinuousSections([...pageOne.tables,...pageTwo.tables]);
assert.equal(merged.length,1,"Compatible page tables should become one continuous section");
assert.deepEqual(merged[0].sourcePages,[1,2]);
assert.deepEqual(merged[0].rows.at(-1),["Audit","9000.00"]);
const pageOrdered=[...pageOne.tables,...pageTwo.tables];
assert.equal(pageOrdered.length,2,"Page-wise extraction must retain source page boundaries");
assert.deepEqual(pageOrdered.map(section=>section.page),[1,2]);

const wrappedReportTable=extractGeneralPdfPage([
  chunk("Finding",78,292),chunk("Metric",188,292),chunk("n",243,292),chunk("Implication",278,292),chunk("Recommended Action",413,292),
  chunk("Overall Completion",78,272),chunk("86.2%",188,272),chunk("3,99",243,272),chunk("Masks critical outliers",278,272),chunk("Segment by course",413,272),
  chunk("Rate",78,261),chunk("2",243,261),chunk("in six courses",278,261),chunk("and role",413,261),
  chunk("Pending Incomplete",78,241),chunk("550",188,241),chunk("550",243,241),chunk("Prioritise by status",278,241),chunk("then days idle",413,241),
  chunk("Actions",78,230),chunk("records",188,230),chunk("within each",413,230),
  chunk("group",413,218),
  chunk("Quiz Fail Rate",78,198),chunk("71.4%",188,198),chunk("42",243,198),chunk("Content needs work",278,198),chunk("Rewrite modules",413,198),
  chunk("quiz",243,187),chunk("atte",243,175),chunk("mpts",243,164),
],5);
assert.equal(wrappedReportTable.tables.length,1,"Wrapped cells must remain one logical table");
assert.deepEqual(wrappedReportTable.tables[0].columns,["Finding","Metric","n","Implication","Recommended Action"]);
assert.equal(wrappedReportTable.tables[0].rows.length,3,"Continuation lines must join their logical rows");
assert.equal(wrappedReportTable.tables[0].rows[0][0],"Overall Completion Rate");
assert.equal(wrappedReportTable.tables[0].rows[0][2],"3,992");
assert.equal(wrappedReportTable.tables[0].rows[1][4],"then days idle within each group");
assert.equal(wrappedReportTable.tables[0].rows[2][2],"42 quiz attempts");

const priorTablePage=extractGeneralPdfPage([
  chunk("#",78,700),chunk("Section",98,700),chunk("Change",193,700),chunk("Type",442,700),
  chunk("18",78,680),chunk("Role analysis",98,680),chunk("Only one account has an assignment",193,680),chunk("Clarification",442,680),
],15);
const continuationTablePage=extractGeneralPdfPage([
  chunk("#",78,706),chunk("Section",98,706),chunk("Change",193,706),chunk("Type",442,706),
  chunk("and three accounts have none.",193,686),
  chunk("The dashboard annotation was",193,675),
  chunk("updated to reflect the",193,663),
  chunk("distinction.",193,652),
  chunk("19",78,632),chunk("Throughout",98,632),chunk("Benchmark formalised",193,632),chunk("New insight",442,632),
  chunk("for future reports",193,621),chunk("added",442,621),
],16);
const crossPageTable=mergeContinuousSections([...priorTablePage.tables,...continuationTablePage.tables]);
assert.equal(crossPageTable.length,1,"Repeated headers must reconnect tables across source pages");
assert.equal(crossPageTable[0].rows.length,2);
assert.match(crossPageTable[0].rows[0][2],/three accounts have none/,"Leading continuation text must append to the previous page row");
assert.deepEqual(crossPageTable[0].rows[1],["19","Throughout","Benchmark formalised for future reports","New insight added"]);

const mixedNarrativeAndTable=extractGeneralPdfPage([
  chunk("Executive summary",50,760),
  chunk("This narrative must remain editable when the same page also contains a table.",50,740),
  chunk("Finding",78,700),chunk("Metric",188,700),chunk("n",243,700),chunk("Implication",278,700),chunk("Recommended Action",413,700),
  chunk("Completion Rate",78,680),chunk("86.2%",188,680),chunk("3,992",243,680),chunk("Review outliers",278,680),chunk("Segment results",413,680),
],6);
assert.equal(mixedNarrativeAndTable.tables.length,2,"Mixed pages must retain both narrative text and tables");
assert.equal(mixedNarrativeAndTable.tables[0].kind,"text");
assert.match(mixedNarrativeAndTable.tables[0].text,/narrative must remain editable/);
assert.equal(mixedNarrativeAndTable.tables[1].kind,"table");

const mixedKeyValuesAndTable=extractGeneralPdfPage([
  chunk("Phone: 000000",50,760),
  chunk("Reference: SYNTHETIC",50,740),
  chunk("Email: example.invalid",50,720),
  chunk("Item",50,640),chunk("Amount",260,640),
  chunk("Service",50,610),chunk("100.00",260,610),
],8);
const keyValueSection=mixedKeyValuesAndTable.tables.find(section=>section.title.includes("Key/value details"));
assert.deepEqual(keyValueSection?.columns,["Field","Value"],"Repeated label/value fields must remain structured beside an extracted table");
assert.equal(keyValueSection?.rows.length,3);

const wrappedKeyValues=extractGeneralPdfPage([
  chunk("Analysis overview",72,740),
  chunk("This introduction must not be discarded.",72,720),
  chunk("Question 1: Who should be contacted?",72,700),
  chunk("What the data says:",81,670),chunk("Start with the manager cohort.",187,670),
  chunk("This continuation belongs to the same value.",187,657),
  chunk("Question 2: Which course needs work?",72,620),
  chunk("What the data says:",81,590),chunk("The assessment failure rate is high.",187,590),
  chunk("Break it into smaller modules.",187,577),
],7);
assert.equal(wrappedKeyValues.tables.length,2);
assert.equal(wrappedKeyValues.tables[0].kind,"text");
const wrappedKeyValueTable=wrappedKeyValues.tables[1];
assert.deepEqual(wrappedKeyValueTable.columns,["Field","Value"]);
assert.equal(wrappedKeyValueTable.rows[1][1],"Start with the manager cohort. This continuation belongs to the same value.");
assert.equal(wrappedKeyValueTable.rows[3][1],"The assessment failure rate is high. Break it into smaller modules.");

const inferred=extractGeneralPdfPage([
  chunk("Item  Qty  Price",50,700),
  chunk("Paper  4  125.00",50,660),
  chunk("Ink  2  850.00",50,620),
],3);
assert.equal(inferred.tables[0].kind,"table");
assert.equal(inferred.tables[0].columns.length,3,"Repeated spacing should infer columns before text fallback");
assert.match(inferred.tables[0].fallbackReason,/inferred/i);

const fallback=extractGeneralPdfPage([chunk("A paragraph without a repeated layout",50,700)],4);
assert.equal(fallback.tables[0].kind,"text");
assert.equal(fallback.tables[0].reviewRequired,true);
assert.match(fallback.tables[0].fallbackReason,/No reliable table/i);
assert.equal(normalizeGeneralPdfSections([{...pageOne.tables[0],kind:undefined}])[0].kind,"table");
assert.equal(validExtractedTables([...merged,...fallback.tables]),true);
assert.equal(validExtractedTables([{columns:["Invoice"],rows:[{"0":"Consulting"}]}]),false);
assert.equal(validExtractedTables([{columns:["Invoice"],rows:[[12500]]}]),false);
assert.equal(validExtractedTables([{columns:[12500],rows:[["Consulting"]]}]),false);

const fragments=flagStructuralFragments([1,2,3].map(index=>({
  id:`fragment-${index}`,page:5,sourcePages:[5],kind:"table",title:`Fragment ${index}`,
  columns:["Particulars","Amount"],rows:[[String(index),String(index*100)]],confidence:94,reviewRequired:false,
})));
assert.equal(fragments.sections.every(section=>section.reviewRequired),true,"Three small same-page tables must be flagged as possible fragments");
assert.ok(fragments.sections.every(section=>(section.structureConfidence||100)<75));
assert.match(fragments.warnings[0],/fragments/i);

const balanceSheet=await PDFDocument.create(),balanceFont=await balanceSheet.embedFont(StandardFonts.Helvetica);
const amountAnchors=[90,230,282,334,480,534];
const drawAmount=(page,value,anchor,y)=>{
  page.drawText(value,{x:anchor-balanceFont.widthOfTextAtSize(value,9),y,size:9,font:balanceFont});
};
const balancePageOne=balanceSheet.addPage([595,842]);
balancePageOne.drawText("Previous Year",{x:35,y:720,size:9,font:balanceFont});
balancePageOne.drawText("LIABILITIES",{x:103,y:700,size:10,font:balanceFont});
balancePageOne.drawText("Current Year",{x:190,y:720,size:9,font:balanceFont});
balancePageOne.drawText("Previous Year",{x:290,y:720,size:9,font:balanceFont});
balancePageOne.drawText("ASSETS",{x:350,y:700,size:10,font:balanceFont});
balancePageOne.drawText("Current Year",{x:440,y:720,size:9,font:balanceFont});
balancePageOne.drawText("Trade",{x:104,y:650,size:9,font:balanceFont});
balancePageOne.drawText("payables",{x:104,y:640,size:9,font:balanceFont});
drawAmount(balancePageOne,"4,328,487.",amountAnchors[0],650);
drawAmount(balancePageOne,"00",amountAnchors[0],640);
drawAmount(balancePageOne,"5,215,858.",amountAnchors[1],650);
drawAmount(balancePageOne,"00",amountAnchors[1],640);
balancePageOne.drawText("Inventory",{x:350,y:650,size:9,font:balanceFont});
drawAmount(balancePageOne,"0.00",amountAnchors[3],650);
drawAmount(balancePageOne,"43,164.00",amountAnchors[4],650);
balancePageOne.drawText("Loan",{x:104,y:610,size:9,font:balanceFont});
drawAmount(balancePageOne,"10,000.00",amountAnchors[0],610);
drawAmount(balancePageOne,"12,000.00",amountAnchors[1],610);
balancePageOne.drawText("Cash",{x:350,y:610,size:9,font:balanceFont});
drawAmount(balancePageOne,"3,000.00",amountAnchors[3],610);
drawAmount(balancePageOne,"4,000.00",amountAnchors[4],610);
balancePageOne.drawText("Vendor",{x:350,y:570,size:9,font:balanceFont});
drawAmount(balancePageOne,"1,000.00",amountAnchors[3],570);
drawAmount(balancePageOne,"2,000.00",amountAnchors[4],570);
const balancePageTwo=balanceSheet.addPage([595,842]);
balancePageTwo.drawText("limited",{x:350,y:690,size:9,font:balanceFont});
for(const [row,y] of [["Capital",650],["Taxes",610],["Total",570]]){
  balancePageTwo.drawText(row,{x:104,y,size:9,font:balanceFont});
  balancePageTwo.drawText(row,{x:350,y,size:9,font:balanceFont});
  amountAnchors.forEach((anchor,index)=>drawAmount(balancePageTwo,`${index+1},000.00`,anchor,y));
}
const balanceExtraction=await extractGeneralPdf(new Uint8Array(await balanceSheet.save()));
const balanceTables=balanceExtraction.tables.filter(section=>section.kind==="table");
assert.equal(balanceTables.length,2,"A mirrored balance sheet must yield one coherent eight-column table per source page");
assert.ok(balanceTables.every(table=>table.columns.length===8));
const tradeRow=balanceTables[0].rows.find(row=>row[1]==="Trade payables");
assert.equal(tradeRow?.[0],"4,328,487.00","Wrapped decimal fragments must stay in the source amount cell");
assert.equal(tradeRow?.[1],"Trade payables","Wrapped labels must stay in one logical row");
assert.equal(balanceTables[0].rows.at(-1)[5],"Vendor limited","A label split across pages must reconnect without creating a fragment table");
assert.equal(balanceTables[1].rows.some(row=>row[5]==="limited"),false);
const financialWorkbook=unzipSync(buildGeneralPdfWorkbook("Synthetic financial statements",balanceExtraction.tables));
assert.match(strFromU8(financialWorkbook["xl/workbook.xml"]),/sheet name="Balance Sheet"/);
const financialSheet=strFromU8(financialWorkbook["xl/worksheets/sheet1.xml"]);
assert.match(financialSheet,/Trade payables/,"Financial statement descriptions must be present in Excel");
assert.doesNotMatch(financialSheet,/Unified editable extraction|cell confidence|Review note|Page 1 · Text/,"Financial statement Excel must omit converter audit prose");
assert.match(financialSheet,/<pane ySplit="3"/,"Financial statement headers should remain frozen while scrolling");
assert.match(financialSheet,/Liabilities/);
assert.match(financialSheet,/Assets/);

const multiStatement=await PDFDocument.create(),multiFont=await multiStatement.embedFont(StandardFonts.Helvetica);
const layouts=[
  {title:"BALANCE SHEET AS ON 31 March 2025",left:"LIABILITIES",right:"ASSETS",anchors:[90,230,282,334,480,534]},
  {title:"TRADING ACCOUNT FOR THE YEAR ENDED 31 March 2025",left:"PARTICULARS",right:"PARTICULARS",anchors:[100,235,283,347,483,533]},
];
const drawMultiAmount=(page,value,anchor,y)=>page.drawText(value,{x:anchor-multiFont.widthOfTextAtSize(value,9),y,size:9,font:multiFont});
for(const [layoutIndex,layout] of layouts.entries()){
  const headerPage=multiStatement.addPage([595,842]);
  headerPage.drawText(layout.title,{x:150,y:760,size:10,font:multiFont});
  headerPage.drawText("Previous Year",{x:35,y:730,size:9,font:multiFont});
  headerPage.drawText(layout.left,{x:105,y:710,size:9,font:multiFont});
  headerPage.drawText("Current Year",{x:190,y:730,size:9,font:multiFont});
  headerPage.drawText("Previous Year",{x:290,y:730,size:9,font:multiFont});
  headerPage.drawText(layout.right,{x:355,y:710,size:9,font:multiFont});
  headerPage.drawText("Current Year",{x:440,y:730,size:9,font:multiFont});
  headerPage.drawText(layoutIndex?"Opening stock":"Trade payables",{x:layoutIndex?112:104,y:660,size:9,font:multiFont});
  headerPage.drawText(layoutIndex?"Sales":"Fixed asset",{x:layoutIndex?359:350,y:660,size:9,font:multiFont});
  layout.anchors.forEach((anchor,index)=>drawMultiAmount(headerPage,`${index+1},000.00`,anchor,660));
  headerPage.drawText(layoutIndex?"Purchases":"Reserve",{x:layoutIndex?112:104,y:630,size:9,font:multiFont});
  headerPage.drawText(layoutIndex?"Returns":"Bank",{x:layoutIndex?359:350,y:630,size:9,font:multiFont});
  layout.anchors.forEach((anchor,index)=>drawMultiAmount(headerPage,`${index+11},000.00`,anchor,630));
  if(layoutIndex){
    headerPage.drawText("BY GROSS PROFIT",{x:359,y:600,size:9,font:multiFont});
    drawMultiAmount(headerPage,"25,000.00",layout.anchors[3],600);
    drawMultiAmount(headerPage,"30,000.00",layout.anchors[5],600);
    headerPage.drawText("BY INDIRECT",{x:359,y:590,size:9,font:multiFont});
    headerPage.drawText("INCOME",{x:369,y:584,size:9,font:multiFont});
  }
  const continuationPage=multiStatement.addPage([595,842]);
  continuationPage.drawText(layoutIndex?"Insurance":"Long vendor",{x:layoutIndex?112:104,y:680,size:9,font:multiFont});
  continuationPage.drawText(layoutIndex?"Discount":"Cash",{x:layoutIndex?359:350,y:680,size:9,font:multiFont});
  layout.anchors.forEach((anchor,index)=>drawMultiAmount(continuationPage,`${index+2},500.00`,anchor,680));
  continuationPage.drawText(layoutIndex?"Depreciation":"Taxes",{x:layoutIndex?112:104,y:650,size:9,font:multiFont});
  continuationPage.drawText(layoutIndex?"Interest":"Stock asset",{x:layoutIndex?359:350,y:650,size:9,font:multiFont});
  layout.anchors.forEach((anchor,index)=>drawMultiAmount(continuationPage,`${index+12},500.00`,anchor,650));
}
const multiExtraction=await extractGeneralPdf(new Uint8Array(await multiStatement.save()));
const multiTables=multiExtraction.tables.filter(section=>section.fallbackReason?.includes("Mirrored financial statement columns"));
assert.deepEqual(multiTables.map(section=>section.title),[
  "Balance Sheet","Balance Sheet","Trading Account and Profit & Loss","Trading Account and Profit & Loss",
],"Each mirrored statement family must use its own page geometry");
assert.equal(multiTables[0].rows.find(row=>row[1]==="Trade payables")?.[5],"Fixed asset");
assert.equal(multiTables[1].rows.find(row=>row[1]==="Long vendor")?.[5],"Cash");
assert.equal(multiTables[2].rows.find(row=>row[1]==="Opening stock")?.[5],"Sales");
assert.equal(multiTables[3].rows.find(row=>row[1]==="Insurance")?.[5],"Discount");
assert.equal(multiTables[2].rows.some(row=>row[5]==="BY GROSS PROFIT BY INDIRECT INCOME"),false);
assert.equal(multiTables[2].rows.some(row=>row[5]==="BY INDIRECT INCOME"),true,"New financial headings must not merge into the preceding amount row");
const multiWorkbook=unzipSync(buildGeneralPdfWorkbook("Multi-statement",multiTables));
const multiWorkbookXml=strFromU8(multiWorkbook["xl/workbook.xml"]);
assert.match(multiWorkbookXml,/sheet name="Balance Sheet"/);
assert.match(multiWorkbookXml,/sheet name="Trading &amp; P&amp;L"/);
assert.ok(multiWorkbook["xl/worksheets/sheet2.xml"],"Each financial statement family should receive its own worksheet");

const syntheticId=Array.from({length:12},(_,index)=>String((index+1)%10)).join("");
const sensitive=[{id:"id",page:1,kind:"table",title:"Government of India Aadhaar",columns:["Name","Aadhaar"],rows:[["Synthetic Person",syntheticId]],confidence:90}];
assert.equal(detectSensitiveDocument(sensitive).some(item=>item.kind==="Aadhaar"),true);
assert.equal(maskSensitiveValue(`Aadhaar ${syntheticId}`).endsWith(syntheticId.slice(-4)),true);
assert.equal(maskSensitiveValue(`Aadhaar ${syntheticId}`).includes(syntheticId.slice(0,4)),false);

const csvText=strFromU8(buildGeneralTableCsv(pageOne.tables[0]));
assert.match(csvText,/Invoice,Amount/);
assert.match(csvText,/Consulting,12500\.00/);
const csvArchive=unzipSync(buildGeneralTablesCsvArchive("Client invoice",[...pageOne.tables,...pageTwo.tables]));
assert.equal(Object.keys(csvArchive).length,2,"Each extracted table must be exported as an independent CSV file");
assert.ok(Object.values(csvArchive).every(bytes=>bytes[0]===0xef&&bytes[1]===0xbb&&bytes[2]===0xbf),"CSV files must include an Excel-friendly UTF-8 marker");

const source=await PDFDocument.create();
source.addPage([100,200]);source.addPage([200,300]);source.addPage([300,400]);
const sourceBytes=await source.save();
const plainSecurity=await inspectPdfSecurity(new Uint8Array(sourceBytes));
assert.deepEqual(plainSecurity,{encrypted:false,pages:3},"Plain PDFs must be identified before security processing");
const normalizedRedaction=normalizeRedactionBox({pageNumber:1,x:.8,y:.7,width:-.3,height:-.2});
assert.equal(normalizedRedaction.pageNumber,1);
assert.ok(Math.abs(normalizedRedaction.x-.5)<1e-9&&Math.abs(normalizedRedaction.y-.5)<1e-9);
assert.ok(Math.abs(normalizedRedaction.width-.3)<1e-9&&Math.abs(normalizedRedaction.height-.2)<1e-9);
const editedBytes=await saveEditedPdf(new Uint8Array(sourceBytes),[
  {id:"page-3",sourceIndex:2,pageNumber:3,rotation:90,thumbnail:""},
  {id:"page-1",sourceIndex:0,pageNumber:1,rotation:0,thumbnail:""},
]);
const edited=await PDFDocument.load(editedBytes),pages=edited.getPages();
assert.equal(pages.length,2,"Raw source-page reordering must remain available");
assert.equal(pages[0].getWidth(),300);
assert.equal(pages[0].getRotation().angle,90);

assert.deepEqual(parsePageGroups("1-2, 3-end",3),[[1,2],[3]]);
assert.throws(()=>parsePageGroups("0-2",3),/outside 1-3/);
for(const id of ["merge-pdf","split-pdf","compress-pdf","rotate-pdf","remove-pages","reorder-pdf","protect-pdf","unlock-pdf","redact-pdf"])assert.equal(livePdfUtilityIds.has(id),true);
const utilityInput={name:"source.pdf",type:"application/pdf",bytes:new Uint8Array(sourceBytes)};
const secondInput={name:"second.pdf",type:"application/pdf",bytes:new Uint8Array(sourceBytes)};
const mergedUtility=await runPdfUtility("merge-pdf",[utilityInput,secondInput],{outputName:"merged"});
assert.equal((await PDFDocument.load(mergedUtility[0].bytes)).getPageCount(),6,"Merge PDF must preserve every page");
const splitUtility=await runPdfUtility("split-pdf",[utilityInput],{pageRanges:"1-2, 3"});
assert.equal(splitUtility.length,2);
assert.equal((await PDFDocument.load(splitUtility[0].bytes)).getPageCount(),2);
const removedUtility=await runPdfUtility("remove-pages",[utilityInput],{pageRanges:"2"});
assert.equal((await PDFDocument.load(removedUtility[0].bytes)).getPageCount(),2);
const rotatedUtility=await runPdfUtility("rotate-pdf",[utilityInput],{rotation:180});
assert.equal((await PDFDocument.load(rotatedUtility[0].bytes)).getPages()[0].getRotation().angle,180);
const reorderedUtility=await runPdfUtility("reorder-pdf",[utilityInput],{pages:[
  {id:"page-3",sourceIndex:2,pageNumber:3,rotation:90,thumbnail:""},
  {id:"page-1",sourceIndex:0,pageNumber:1,rotation:0,thumbnail:""},
]});
const reorderedDocument=await PDFDocument.load(reorderedUtility[0].bytes);
assert.equal(reorderedDocument.getPages()[0].getWidth(),300);
assert.equal(reorderedDocument.getPages()[0].getRotation().angle,90);
const invoicePdf=await PDFDocument.create(),invoicePage=invoicePdf.addPage([500,700]);
invoicePage.drawText("Invoice",{x:50,y:650,size:12});invoicePage.drawText("Amount",{x:260,y:650,size:12});
invoicePage.drawText("Consulting",{x:50,y:610,size:12});invoicePage.drawText("12500.00",{x:260,y:610,size:12});
invoicePage.drawText("Filing",{x:50,y:570,size:12});invoicePage.drawText("2500.00",{x:260,y:570,size:12});
const invoiceInput={name:"invoice.pdf",type:"application/pdf",bytes:new Uint8Array(await invoicePdf.save())};
const [textUtility]=await runPdfUtility("pdf-text",[invoiceInput]);
const [wordUtility]=await runPdfUtility("pdf-word",[invoiceInput]);
const [csvUtility]=await runPdfUtility("pdf-csv",[invoiceInput]);
assert.match(strFromU8(textUtility.bytes),/Consulting/);
assert.match(strFromU8(unzipSync(wordUtility.bytes)["word/document.xml"]),/Consulting/);
assert.match(strFromU8(csvUtility.bytes),/Consulting,12500\.00/);

const taxInvoicePdf=await PDFDocument.create(),taxPage=taxInvoicePdf.addPage([612,792]);
[
  ["Tax Invoice",284,748],["FROM:",67,730],["SYNTHETIC SUPPLIER",67,712],
  ["1 Test Road, Bengaluru 560001",67,696],["Invoice No.",327,688],["2026/07",367,688],
  ["DATE :",440,688],["29/07/2026",468,688],["Invoice To. :",67,674],
  ["SYNTHETIC CUSTOMER",67,658],["2 Client Road, Bengaluru 560002",67,642],
  ["Service Category : PROFESSIONAL SERVICES",327,642],["GST NO",327,622],
  ["29ABCDE1234F1Z5",360,622],["PAN No.",440,622],["ABCDE1234F",489,622],
  ["SAC No.",327,602],["9983",360,602],["Registration Number : 29AAAAA0000A1Z5",67,580],
  ["Code / Description",67,520],["Quantity",380,520],["Rate (Rs.)",444,520],["Amount In (Rs.)",498,520],
  ["Accounting services",67,500],["1",392,500],["12,500.00",447,500],["12,500.00",519,500],
  ["Sub Total",327,440],["12,500.00",519,440],["GST",67,424],
  ["CGST @9%",67,408],["1,125.00",523,408],["SGST @9%",67,392],["1,125.00",523,392],
  ["Sub Total",327,376],["14,750.00",519,376],["Grand Total",314,360],["1",392,360],["14,750.00",519,360],
  ["Total Invoice Value in Words (INR) :",67,334],["Fourteen thousand seven hundred and fifty only.",67,318],
  ["Payment Terms : Due on receipt.",67,292],["FOR.",485,260],["Authorised Signatory",459,220],
].forEach(([text,x,y])=>taxPage.drawText(text,{x,y,size:8}));
taxInvoicePdf.addPage([612,792]);
const taxInvoiceBytes=new Uint8Array(await taxInvoicePdf.save());
const taxInvoiceExtraction=await extractGeneralPdf(taxInvoiceBytes.slice());
assert.equal(taxInvoiceExtraction.scannedPages,0,"A blank print page must be skipped instead of invoking OCR");
assert.match(taxInvoiceExtraction.warnings.join(" "),/blank print page skipped/);
assert.deepEqual(taxInvoiceExtraction.tables.map(section=>section.invoiceRole),["header","items","totals","notes"]);
assert.equal(taxInvoiceExtraction.tables.find(section=>section.invoiceRole==="header").rows.find(row=>row[0]==="Supplier")[1].includes("SYNTHETIC SUPPLIER"),true);
assert.equal(taxInvoiceExtraction.tables.find(section=>section.invoiceRole==="items").rows[0][3],"12,500.00");
const taxWorkbook=unzipSync(buildGeneralPdfWorkbook("Synthetic tax invoice",taxInvoiceExtraction.tables));
assert.match(strFromU8(taxWorkbook["xl/workbook.xml"]),/sheet name="Invoice"/);
const taxSheetXml=strFromU8(taxWorkbook["xl/worksheets/sheet1.xml"]);
assert.match(taxSheetXml,/SYNTHETIC SUPPLIER/);
assert.match(taxSheetXml,/<v>12500<\/v>/,"Invoice amounts must remain typed numeric cells");
const taxCsvPackage=unzipSync(buildGeneralTablesCsvArchive("Synthetic tax invoice",taxInvoiceExtraction.tables));
assert.deepEqual(Object.keys(taxCsvPackage).sort(),[
  "Synthetic_tax_invoice_invoice_header.csv",
  "Synthetic_tax_invoice_invoice_items.csv",
  "Synthetic_tax_invoice_invoice_notes.csv",
  "Synthetic_tax_invoice_invoice_totals.csv",
]);
const [taxExcelUtility]=await runPdfUtility("pdf-excel",[{name:"synthetic-tax-invoice.pdf",type:"application/pdf",bytes:taxInvoiceBytes.slice()}]);
assert.match(taxExcelUtility.name,/\.xlsx$/);
assert.match(taxExcelUtility.summary,/structured invoice sections/);

const pixelPng=new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9YKJgfoAAAAASUVORK5CYII=","base64"));
const [imagePdfUtility]=await runPdfUtility("image-pdf",[{name:"pixel.png",type:"image/png",bytes:pixelPng}],{outputName:"pixel"});
assert.equal((await PDFDocument.load(imagePdfUtility.bytes)).getPageCount(),1);

const scannedInvoicePdf=await PDFDocument.create(),scannedInvoiceImage=await scannedInvoicePdf.embedPng(pixelPng);
const scannedInvoicePage=scannedInvoicePdf.addPage([612,792]);
scannedInvoicePage.drawImage(scannedInvoiceImage,{x:0,y:0,width:612,height:792});
const scannedInvoiceBytes=new Uint8Array(await scannedInvoicePdf.save());
const invoiceOcrChunks=[
  chunk("Tax Invoice",284,748,70),chunk("FROM:",67,730,35),chunk("SYNTHETIC SUPPLIER",67,712,125),
  chunk("Invoice No.",327,688,65),chunk("2026/07",397,688,48),chunk("DATE :",460,688,38),chunk("29/07/2026",500,688,68),
  chunk("Invoice To. :",67,674,70),chunk("SYNTHETIC CUSTOMER",67,658,135),
  chunk("GST NO",327,622,44),chunk("29ABCDE1234F1Z5",375,622,108),chunk("PAN No.",487,622,48),chunk("ABCDE1234F",538,622,68),
  chunk("Code / Description",67,520,110),chunk("Quantity",380,520,50),chunk("Rate (Rs.)",444,520,60),chunk("Amount In (Rs.)",520,520,82),
  chunk("Accounting services",67,500,118),chunk("1",392,500,8),chunk("12,500.00",447,500,58),chunk("12,500.00",535,500,58),
  chunk("Sub Total",327,440,55),chunk("12,500.00",535,440,58),chunk("CGST @9%",67,408,55),chunk("1,125.00",540,408,50),
  chunk("SGST @9%",67,392,55),chunk("1,125.00",540,392,50),chunk("Grand Total",314,360,70),chunk("14,750.00",535,360,58),
  chunk("Total Invoice Value in Words (INR) :",67,334,205),chunk("Fourteen thousand seven hundred and fifty only.",67,318,245),
  chunk("Payment Terms : Due on receipt.",67,292,180),chunk("Authorised Signatory",459,220,105),
].map(value=>({...value,confidence:86}));
const scannedInvoice=await extractGeneralPdf(scannedInvoiceBytes.slice(),undefined,{ocrPage:async(_page,page)=>({
  page,width:612,height:792,confidence:86,engine:"Tesseract.js",chunks:invoiceOcrChunks,tableHtml:[],warnings:["Synthetic invoice OCR regression"],
})});
assert.equal(scannedInvoice.ocrPages,1);
assert.deepEqual(scannedInvoice.tables.map(section=>section.invoiceRole),["header","items","totals","notes"]);
assert.ok(scannedInvoice.tables.every(section=>section.reviewRequired),"Low-confidence invoice OCR must remain review-gated");

const normalizedPaddle=normalizePaddleLayoutResponse({
  result:{
    layoutParsingResults:[{
      prunedResult:{
        width:600,height:800,
        overall_ocr_res:{
          rec_texts:["Date","01/04/2025"],
          rec_scores:[0.98,0.93],
          rec_polys:[
            [[20,60],[60,60],[60,75],[20,75]],
            [[20,100],[85,100],[85,115],[20,115]],
          ],
        },
        table_res_list:[{pred_html:"<table><tr><td>Date</td></tr></table>"}],
      },
    }],
  },
},1);
assert.equal(normalizedPaddle.engine,"PaddleOCR PP-StructureV3");
assert.equal(normalizedPaddle.chunks.length,2);
assert.equal(normalizedPaddle.chunks[0].y,725,"Top-left OCR coordinates must become PDF-style bottom-left coordinates");
assert.equal(Math.round(normalizedPaddle.confidence),96);
assert.equal(normalizedPaddle.tableHtml.length,1);
const scaledPaddle=normalizeOcrPageCoordinates(normalizedPaddle,300,400);
assert.equal(scaledPaddle.width,300);
assert.equal(scaledPaddle.height,400);
assert.equal(scaledPaddle.chunks[0].x,10);
assert.equal(scaledPaddle.chunks[0].y,362.5);

const scannedPdf=await PDFDocument.create();
const scannedImage=await scannedPdf.embedPng(pixelPng),scannedPage=scannedPdf.addPage([600,800]);
scannedPage.drawImage(scannedImage,{x:0,y:0,width:600,height:800});
const scannedBytes=new Uint8Array(await scannedPdf.save());
const ocrChunks=[
  chunk("Date",20,720,35),chunk("Narration",100,720,65),chunk("Reference No",270,720,75),
  chunk("Debit",360,720,40),chunk("Credit",430,720,40),chunk("Balance",500,720,50),
  chunk("01/04/2025",20,680,65),chunk("UPI PAYMENT",100,680,90),chunk("UPI123456",270,680,70),
  chunk("100.00",360,680,45),chunk("900.00",500,680,45),
].map(value=>({...value,confidence:94}));
const mockOcr=async(_page,page)=>({
  page,width:600,height:800,confidence:82,engine:"Tesseract.js",
  chunks:ocrChunks,tableHtml:[],warnings:["Synthetic OCR regression"],
});
const scannedBank=await extractBankStatement("synthetic-scan.pdf",scannedBytes.slice(),undefined,{ocrPage:mockOcr});
assert.equal(scannedBank.scannedPages,1);
assert.equal(scannedBank.ocrPages,1);
assert.equal(scannedBank.ocrEngine,"Tesseract.js");
assert.equal(scannedBank.rows.length,1,"OCR text geometry must enter the bank transaction parser");
assert.equal(scannedBank.rows[0].date,"01/04/2025");
assert.equal(scannedBank.rows[0].debit,100);
assert.equal(scannedBank.rows[0].balance,900);
assert.equal(scannedBank.rows[0].validation,"Valid","A low page-wide average must not flag a transaction whose own OCR evidence is strong");
assert.match(scannedBank.warnings.join(" "),/OCR processed by Tesseract\.js/);

const lowRowOcr=async(_page,page)=>({
  page,width:600,height:800,confidence:94,engine:"Tesseract.js",
  chunks:ocrChunks.map(value=>({...value,confidence:68})),tableHtml:[],warnings:["Synthetic low-row OCR regression"],
});
const lowRowBank=await extractBankStatement("synthetic-low-row-scan.pdf",scannedBytes.slice(),undefined,{ocrPage:lowRowOcr});
assert.equal(lowRowBank.rows[0].validation,"Review","Weak row-level OCR evidence must remain review-gated even when the page average is high");
assert.match(lowRowBank.rows[0].issue||"",/OCR text should be verified/);

const centeredScaledOcr=async(_page,page)=>({
  page,width:1800,height:2400,confidence:91,engine:"Tesseract.js",
  chunks:[
    chunk("Date",300,2160,105),chunk("Instrument No.",600,2160,210),chunk("Particulars",900,2160,195),
    chunk("Debit",1260,2160,120),chunk("Credit",1440,2160,120),chunk("Balance",1620,2160,150),
    chunk("Opening Balance",900,2073,240),chunk("2,29,491.00 Cr",1580,2064,210),
    chunk("30-06-2025",225,2040,195),chunk("Interest Credit",900,2040,270),
    chunk("0.00",1260,2040,90),chunk("1,716.00",1440,2040,135),chunk("2,31,207.00 Cr",1580,2040,210),
    chunk("18-08-2025",225,1920,195),chunk("PAYEE A",900,1920,150),
    chunk("2,25,000.00",1162,1920,138),chunk("0.00",1440,1920,90),chunk("6,207.00 Cr",1580,1920,180),
  ].map(value=>({...value,height:30,confidence:91})),
  tableHtml:[],warnings:["Synthetic centered-header OCR regression"],
});
const centeredScaledBank=await extractBankStatement("synthetic-coop-scan.pdf",scannedBytes.slice(),undefined,{ocrPage:centeredScaledOcr});
assert.equal(centeredScaledBank.rows.length,2,"Raster-scale OCR coordinates must be normalized before date-anchor validation");
assert.equal(centeredScaledBank.rows[0].date,"30-06-2025");
assert.equal(centeredScaledBank.rows[0].credit,1716);
assert.equal(centeredScaledBank.rows[0].balance,231207);
assert.equal(centeredScaledBank.rows[1].debit,225000,"Long Indian-format amounts must remain inside the debit column");
assert.equal(centeredScaledBank.rows[1].balance,6207);

const leadingBalanceRows=parseStatementPage([
  chunk("DATE",67,650,30),chunk("PARTICULARS",112,650,90),chunk("CHQ.NO.",274,650,54),
  chunk("WITHDRAWALS",337,650,85),chunk("DEPOSITS",432,650,70),
  chunk("BALANCE",102,638,55),chunk("ENTRY",171,638,40),chunk("TIME",200,638,35),
  chunk("01-04-25",67,610,65),chunk("DIGITA-MUMBAI/",112,610,120),
  chunk("28,277.84Cr",92,598,90),
  chunk("02-04-25",67,580,65),chunk("DIGITA-MUMBAI/IMPS/P2A/509106837",112,580,190),
  chunk("3,133.94",434,580,55),chunk("31,411.78Cr",92,568,90),
  chunk("83-84-25",67,550,65),chunk("UPI/509321321807/14:57:10/UPI/cr",112,550,190),
  chunk("199",265,550,22),chunk("48,154.82",350,550,65),chunk("16,743.04Dr",92,538,90),
],1,528,"synthetic-bob-leading-balance");
assert.equal(leadingBalanceRows.rows.length,3,"A balance line before Particulars must remain attached to its dated transaction");
assert.equal(leadingBalanceRows.rows[0].balance,28277.84);
assert.equal(leadingBalanceRows.rows[0].narration,"DIGITA-MUMBAI/","Opening balance text must not merge into the next narration");
assert.equal(leadingBalanceRows.rows[1].credit,3133.94,"The Deposit column must remain a credit");
assert.equal(leadingBalanceRows.rows[1].balance,31411.78,"A leading balance line must not become a transaction amount");
assert.equal(leadingBalanceRows.rows[1].narration,"DIGITA-MUMBAI/IMPS/P2A/509106837","Balance and deposit values must not leak into narration");
assert.equal(leadingBalanceRows.rows[2].debit,48154.82,"The Withdrawal column must remain a debit");
assert.equal(leadingBalanceRows.rows[2].balance,-16743.04,"A Dr running balance must remain negative");
assert.equal(leadingBalanceRows.rows[2].ref,"199","Short cheque numbers must remain in the reference column");
assert.equal(leadingBalanceRows.rows[2].date,"03-04-25","OCR-confused zeroes in the date column must be normalized only after calendar validation");

const duplicateScanPdf=await PDFDocument.create();
const duplicateImage=await duplicateScanPdf.embedPng(pixelPng);
const duplicatePageOne=duplicateScanPdf.addPage([528,792]),duplicatePageTwo=duplicateScanPdf.addPage([528,792]);
duplicatePageOne.drawImage(duplicateImage,{x:0,y:0,width:528,height:792});
duplicatePageTwo.drawImage(duplicateImage,{x:0,y:0,width:528,height:792});
const duplicateScanBytes=new Uint8Array(await duplicateScanPdf.save());
const duplicateRows=Array.from({length:6},(_,index)=>[
  chunk(`${String(index+1).padStart(2,"0")}-10-25`,67,610-index*30,65),
  chunk(`DIGITA-MUMBAI/NEFT-AXISCN11034${index}`,112,610-index*30,190),
  chunk(`${1000+index*100}.00`,432,610-index*30,55),
  chunk(`${20000+index*1000}.00Cr`,92,598-index*30,90),
]).flat();
const duplicateScanOcr=async(_page,page)=>({
  page,width:528,height:792,confidence:91,engine:"Tesseract.js",
  chunks:[
    chunk("DATE",67,650,30),chunk("PARTICULARS",112,650,90),chunk("CHQ.NO.",274,650,54),
    chunk("WITHDRAWALS",337,650,85),chunk("DEPOSITS",432,650,70),
    chunk("BALANCE",102,638,55),chunk("ENTRY",171,638,40),chunk("TIME",200,638,35),
    ...duplicateRows.slice(0,page===1?20:24),
  ].map(value=>({...value,confidence:91})),
  tableHtml:[],warnings:["Synthetic duplicate photographed-page regression"],
});
const duplicateScanBank=await extractBankStatement("synthetic-duplicate-scan.pdf",duplicateScanBytes,undefined,{ocrPage:duplicateScanOcr});
assert.equal(duplicateScanBank.rows.length,6,"A clearer repeated photograph must replace, not duplicate, the overlapping transaction block");

const scannedGeneral=await extractGeneralPdf(scannedBytes.slice(),undefined,{ocrPage:mockOcr});
assert.equal(scannedGeneral.scannedPages,1);
assert.equal(scannedGeneral.ocrPages,1);
assert.equal(scannedGeneral.ocrEngine,"Tesseract.js");
assert.ok(scannedGeneral.tables.some(section=>section.kind==="table"));
assert.ok(scannedGeneral.tables.every(section=>section.reviewRequired||section.confidence>=88));

console.log(JSON.stringify({
  pageOrderedExtraction:{sections:pageOrdered.length,sourcePages:2,secondaryStructuring:"passed",wrappedRows:"passed",flaggedTextFallback:true},
  structureReview:{fragmentedSections:fragments.sections.length,separateConfidence:true},
  review:{tableCorrection:"enabled",narrativeEditing:"disabled",sensitiveMasking:"passed"},
  exports:{csvFiles:2,pdfToWord:"live extraction transcript"},
  sourcePageOperations:{pages:2,reordered:true,rotated:90},
  liveUtilities:{mergedPages:6,splitFiles:2,removedPages:1,rotated:180,reordered:true,text:true,word:true,csv:true,imageToPdf:true},
  ocr:{paddleResponse:"normalized",bankRows:scannedBank.rows.length,generalSections:scannedGeneral.tables.length,reviewRequired:true},
}));
