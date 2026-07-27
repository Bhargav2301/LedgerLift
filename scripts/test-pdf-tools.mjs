import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { buildGeneralTableCsv, buildGeneralTablesCsvArchive } from "../app/general-csv-export.ts";
import { extractGeneralPdf, extractGeneralPdfPage, flagStructuralFragments, mergeContinuousSections, normalizeGeneralPdfSections } from "../app/general-pdf-extractor.ts";
import { detectSensitiveDocument, maskSensitiveValue } from "../app/general-pdf-privacy.ts";
import { validExtractedTables } from "../app/general-pdf-validation.ts";
import { saveEditedPdf } from "../app/pdf-editor.ts";
import { livePdfUtilityIds, parsePageGroups, runPdfUtility } from "../app/pdf-utility-engine.ts";
import { extractBankStatement } from "../app/pdf-extractor.ts";
import { normalizePaddleLayoutResponse } from "../app/ocr-types.ts";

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
for(const id of ["merge-pdf","split-pdf","compress-pdf","rotate-pdf","remove-pages","reorder-pdf"])assert.equal(livePdfUtilityIds.has(id),true);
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
const pixelPng=new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9YKJgfoAAAAASUVORK5CYII=","base64"));
const [imagePdfUtility]=await runPdfUtility("image-pdf",[{name:"pixel.png",type:"image/png",bytes:pixelPng}],{outputName:"pixel"});
assert.equal((await PDFDocument.load(imagePdfUtility.bytes)).getPageCount(),1);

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

const scannedPdf=await PDFDocument.create();
scannedPdf.addPage([600,800]);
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
assert.equal(scannedBank.rows[0].validation,"Review","OCR rows remain reviewable below the confidence threshold");
assert.match(scannedBank.warnings.join(" "),/OCR processed by Tesseract\.js/);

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
