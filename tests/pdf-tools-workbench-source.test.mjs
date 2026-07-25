import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const source=fs.readFileSync(new URL("../app/pdf-tools/pdf-tools-client.tsx",import.meta.url),"utf8");
const extractor=fs.readFileSync(new URL("../app/general-pdf-extractor.ts",import.meta.url),"utf8");
const exportRoute=fs.readFileSync(new URL("../app/api/pdf-exports/route.ts",import.meta.url),"utf8");
const documentRoute=fs.readFileSync(new URL("../app/api/pdf-documents/route.ts",import.meta.url),"utf8");

test("PDF tools compare the source and page-ordered extraction side by side",()=>{
  assert.match(source,/pdf-review-split/);
  assert.match(source,/Original source PDF/);
  assert.match(source,/<iframe/);
  assert.match(source,/PAGE-ORDERED EXTRACTION/);
  assert.match(source,/Filter source page/);
  assert.match(source,/Show source page/);
  assert.match(extractor,/flagStructuralFragments\(tables\)/);
  assert.doesNotMatch(extractor,/flagStructuralFragments\(mergeContinuousSections\(tables\)\)/);
});

test("source-content editing and reflowed document exports are removed",()=>{
  assert.match(source,/Source-content editing is disabled/);
  assert.doesNotMatch(source,/\+ Add row/);
  assert.doesNotMatch(source,/addFormulaColumn/);
  assert.doesNotMatch(source,/Map &amp; merge up/);
  assert.doesNotMatch(source,/buildGeneralPdfWorkbook/);
  assert.doesNotMatch(source,/buildGeneralPdfDocx/);
  assert.doesNotMatch(source,/buildGeneralPdfDocument/);
  assert.doesNotMatch(source,/Export Excel/);
  assert.doesNotMatch(source,/Docs \(\.docx\)/);
});

test("table transcription can be copied, corrected, saved, and exported only as CSV",()=>{
  assert.match(source,/Copy table/);
  assert.match(source,/updateCell/);
  assert.match(source,/updateHeader/);
  assert.match(source,/Save table corrections/);
  assert.match(source,/Export tables as CSV/);
  assert.match(source,/buildGeneralTableCsv/);
  assert.match(source,/buildGeneralTablesCsvArchive/);
  assert.match(exportRoute,/new Set\(\["pdf","csv"\]\)/);
  assert.match(documentRoute,/validTranscriptionCorrection/);
  assert.match(documentRoute,/existing table headers and cells/);
  assert.match(documentRoute,/pdf_document\.transcription_corrected/);
  assert.doesNotMatch(exportRoute,/xlsx/);
  assert.doesNotMatch(exportRoute,/docx/);
});

test("narrative extraction is copy-only",()=>{
  assert.match(source,/Copy text/);
  assert.match(source,/pdf-copy-text/);
  assert.doesNotMatch(source,/Editable text for/);
  assert.doesNotMatch(source,/Convert text to table/);
  assert.doesNotMatch(source,/pdf-text-editor/);
});

test("page organization preserves source content and only reorders or rotates pages",()=>{
  assert.match(source,/Page order &amp; orientation/);
  assert.match(source,/saveEditedPdf/);
  assert.match(source,/movePdfPage/);
  assert.match(source,/togglePdfOrientation/);
  assert.match(source,/Source page/);
  assert.match(source,/content remains unchanged/);
});

test("PDF tools retain privacy controls for sensitive documents",()=>{
  assert.match(source,/detectSensitiveDocument/);
  assert.match(source,/SENSITIVE DOCUMENT DETECTED/);
  assert.match(source,/Reveal sensitive content/);
  assert.match(source,/maskSensitiveValue/);
  assert.match(source,/Keep source PDF for comparison/);
  assert.match(source,/Delete retained source PDF/);
});
