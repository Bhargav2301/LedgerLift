import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const source=fs.readFileSync(new URL("../app/pdf-tools/pdf-tools-client.tsx",import.meta.url),"utf8");
const engine=fs.readFileSync(new URL("../app/pdf-utility-engine.ts",import.meta.url),"utf8");
const styles=fs.readFileSync(new URL("../app/upgrades.css",import.meta.url),"utf8");

test("PDF tools separate Detection and Extraction before Convert, Organize, and Security",()=>{
  assert.match(source,/\["detect","extract","convert","organize","security"\]/);
  assert.match(source,/PDF Detection/);
  assert.match(source,/PDF Extraction/);
  assert.match(source,/pdf-workspace-tabs/);
  assert.match(source,/aria-label="PDF tool groups"/);
});

test("conversion prototype includes all requested from-PDF and to-PDF tools",()=>{
  for(const label of [
    "PDF to Word","PDF to Excel","PDF to PowerPoint","PDF to Image","PDF to CSV","PDF to Text",
    "PDF to Google Sheets","Push to Accounting","Word to PDF","Excel to PDF",
    "PowerPoint to PDF","Image to PDF",
  ])assert.match(source,new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")));
});

test("organization and security workbench includes the requested utilities",()=>{
  for(const label of [
    "Merge PDF","Split PDF","Compress PDF","Rotate PDF","Remove PDF Pages",
    "Reorder PDF Pages","Protect PDF","Unlock PDF","Redact PDF",
  ])assert.match(source,new RegExp(label));
  assert.match(source,/multiple:true/);
  assert.match(source,/draggable=\{Boolean\(selected\.multiple\)\}/);
  assert.match(source,/Processing order/);
  assert.match(source,/Session results/);
  assert.match(source,/Create downloadable result/);
  assert.match(source,/Workspace isolated/);
});

test("live and planned status is explicit without fake conversion results",()=>{
  assert.match(source,/Live where marked/);
  assert.match(source,/Planned tools remain disabled/);
  assert.match(source,/Engine not available/);
  assert.match(source,/Processing stayed in this browser session/);
  assert.match(source,/OCR for scans/);
  assert.match(source,/PaddleOCR when configured/);
  assert.match(source,/private browser fallback/);
  assert.match(source,/Recognizing scanned pages/);
  assert.match(source,/multi-file general conversion is not enabled yet/);
  assert.doesNotMatch(source,/Mock result/);
  assert.doesNotMatch(source,/Download is intentionally disabled/);
});

test("first live utility slice has real byte-processing functions",()=>{
  for(const id of [
    "pdf-word","pdf-excel","pdf-image","pdf-csv","pdf-text","image-pdf","merge-pdf",
    "split-pdf","compress-pdf","rotate-pdf","remove-pages","reorder-pdf",
  ])assert.match(engine,new RegExp(`"${id}"`));
  assert.match(engine,/PDFDocument\.load/);
  assert.match(engine,/output\.copyPages/);
  assert.match(engine,/parsePageGroups/);
  assert.match(engine,/buildGeneralPdfDocx/);
  assert.match(engine,/buildGeneralPdfWorkbook/);
  assert.match(engine,/buildGeneralTablesCsvArchive/);
  assert.match(engine,/page\.render/);
  assert.match(engine,/embedPng/);
  assert.match(engine,/saveEditedPdf/);
  assert.match(source,/runPdfUtility/);
  assert.match(source,/downloadOutput/);
});

test("password protection, unlocking, and permanent visual redaction are live browser-local utilities",()=>{
  for(const id of ["protect-pdf","unlock-pdf","redact-pdf"])assert.match(engine,new RegExp(`"${id}"`));
  assert.match(source,/Local security processing/);
  assert.match(source,/never saved with session results/);
  assert.match(source,/type="password"/);
  assert.match(source,/AES-256 protected copy/);
  assert.match(source,/PdfRedactionEditor/);
  assert.match(source,/authorized to change its security or content/);
  assert.doesNotMatch(source,/Planned security engines/);
});

test("utility grid uses responsive LedgerLift cards and right-hand detail panel",()=>{
  assert.match(styles,/\.pdf-tool-grid\{display:grid/);
  assert.match(styles,/\.pdf-tool-card:hover\{transform:translateY\(-2px\)/);
  assert.match(styles,/\.pdf-utility-layout\{display:grid;grid-template-columns/);
  assert.match(styles,/\.pdf-utility-detail\{position:sticky/);
  assert.match(styles,/@media\(max-width:760px\).*\.pdf-tool-grid\{grid-template-columns:1fr\}/s);
});
