import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { buildGeneralPdfWorkbook } from "../app/general-excel-export.ts";
import { extractGeneralPdfPage } from "../app/general-pdf-extractor.ts";
import { validExtractedTables } from "../app/general-pdf-validation.ts";
import { saveEditedPdf } from "../app/pdf-editor.ts";

const chunk=(text,x,y,width=Math.max(18,text.length*6))=>({text,x,y,width});
const extracted=extractGeneralPdfPage([
  chunk("Invoice",50,700),chunk("Amount",260,700),
  chunk("Consulting",50,660),chunk("12500.00",260,660),
  chunk("Filing",50,620),chunk("2500.00",260,620),
],1);
assert.equal(extracted.tables.length,1);
assert.deepEqual(extracted.tables[0].columns,["Invoice","Amount"]);
assert.deepEqual(extracted.tables[0].rows,[["Consulting","12500.00"],["Filing","2500.00"]]);
assert.equal(validExtractedTables(extracted.tables),true);
assert.equal(validExtractedTables([{columns:["Invoice"],rows:[{"0":"Consulting"}]}]),false);
assert.equal(validExtractedTables([{columns:["Invoice"],rows:[[12500]]}]),false);
assert.equal(validExtractedTables([{columns:[12500],rows:[["Consulting"]]}]),false);

const workbook=buildGeneralPdfWorkbook("Client invoice",extracted.tables),archive=unzipSync(workbook);
const sheet=strFromU8(archive["xl/worksheets/sheet1.xml"]),workbookXml=strFromU8(archive["xl/workbook.xml"]);
assert.match(sheet,/Consulting/);
assert.match(sheet,/<c r="B2" s="2"><v>12500<\/v><\/c>/);
assert.match(workbookXml,/Page 1 · Table 1/);

const source=await PDFDocument.create();
source.addPage([100,200]);source.addPage([200,300]);source.addPage([300,400]);
const sourceBytes=await source.save();
const editedBytes=await saveEditedPdf(new Uint8Array(sourceBytes),[
  {id:"page-3",sourceIndex:2,pageNumber:3,rotation:90,thumbnail:""},
  {id:"page-1",sourceIndex:0,pageNumber:1,rotation:0,thumbnail:""},
]);
const edited=await PDFDocument.load(editedBytes),pages=edited.getPages();
assert.equal(pages.length,2,"Deleted pages must be omitted from the edited PDF");
assert.equal(pages[0].getWidth(),300,"Reordered source page must be first");
assert.equal(pages[0].getRotation().angle,90,"Page rotation must be applied");
assert.equal(pages[1].getWidth(),100);

console.log(JSON.stringify({
  generalExtraction:{tables:1,rows:2,excel:"valid"},
  pdfEditor:{pages:2,reordered:true,rotated:90,deleted:true},
}));
