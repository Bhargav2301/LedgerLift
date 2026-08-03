import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const source=fs.readFileSync(new URL("../app/pdf-tools/pdf-tools-client.tsx",import.meta.url),"utf8");
const security=fs.readFileSync(new URL("../app/pdf-security.ts",import.meta.url),"utf8");
const sidebar=fs.readFileSync(new URL("../app/universal-sidebar-toggle.tsx",import.meta.url),"utf8");
const extractor=fs.readFileSync(new URL("../app/general-pdf-extractor.ts",import.meta.url),"utf8");
const globals=fs.readFileSync(new URL("../app/globals.css",import.meta.url),"utf8");
const upgrades=fs.readFileSync(new URL("../app/upgrades.css",import.meta.url),"utf8");
const exportRoute=fs.readFileSync(new URL("../app/api/pdf-exports/route.ts",import.meta.url),"utf8");
const documentRoute=fs.readFileSync(new URL("../app/api/pdf-documents/route.ts",import.meta.url),"utf8");

test("PDF detection is session-only and confidence-routes before persisted extraction",()=>{
  assert.match(source,/Detection does not save the PDF/);
  assert.match(source,/runSessionDetection/);
  assert.match(source,/classifyPdfDocument/);
  assert.match(source,/Continue to PDF Extraction/);
  assert.match(source,/Classification is ambiguous/);
  assert.match(source,/Choose the output family before continuing/);
  assert.match(source,/Use the Bank Statements workspace/);
});

test("password-protected detection validates locally and offers a password-free download",()=>{
  assert.match(source,/inspectPdfSecurity/);
  assert.match(source,/unlockDetectionPdf/);
  assert.match(source,/Incorrect password or unsupported PDF encryption/);
  assert.match(source,/Download unlocked PDF/);
  assert.match(source,/password is never stored or logged/);
});

test("PDF passwords stay inside the browser security worker and are not persisted, logged, or transmitted",()=>{
  assert.match(security,/createQpdfRunner\(\{env:"browser"/);
  assert.doesNotMatch(security,/\bfetch\s*\(/);
  assert.doesNotMatch(security,/\b(?:localStorage|sessionStorage|indexedDB)\b/);
  assert.doesNotMatch(security,/\bconsole\s*\./);
  assert.match(source,/setPassword\(""\)/);
  assert.match(source,/setPasswordConfirmation\(""\)/);
  assert.match(source,/setDetectionPassword\(""\)/);
});

test("PDF tools compare the source and page-ordered extraction side by side",()=>{
  assert.match(source,/pdf-review-split/);
  assert.match(source,/Original source PDF/);
  assert.match(source,/<iframe/);
  assert.match(source,/PAGE-ORDERED EXTRACTION/);
  assert.match(source,/Filter source page/);
  assert.match(source,/Show source page/);
  assert.match(extractor,/flagStructuralFragments\(repairSpatialPageBoundaries\(tables\)\)/);
  assert.doesNotMatch(extractor,/flagStructuralFragments\(mergeContinuousSections\(tables\)\)/);
});

test("all application views share a navigation toggle that is independent from the brand",()=>{
  assert.match(sidebar,/universal-sidebar-toggle/);
  assert.match(sidebar,/aria-controls=\{sidebarId\}/);
  assert.match(sidebar,/aria-expanded=\{active&&!collapsed\}/);
  assert.match(sidebar,/Open navigation menu/);
  assert.match(sidebar,/Close navigation menu/);
  assert.match(sidebar,/ledgerlift\.sidebar\.desktop\.collapsed/);
  assert.match(globals,/\.brand-mark:after\{display:none\}/);
  assert.match(globals,/\.app-shell\.sidebar-collapsed>\.sidebar/);
  assert.match(globals,/\.admin-shell\.sidebar-collapsed>\.sidebar/);
  assert.doesNotMatch(source,/pdf-sidebar-toggle/);
});

test("PDF tools page extraction uses the document scrollbar",()=>{
  assert.match(upgrades,/\.pdf-pagewise-document[^}]*max-height:none[^}]*overflow:visible/);
  assert.match(upgrades,/\.pdf-readonly-section \.pdf-grid-scroll[^}]*max-height:none/);
});

test("mirrored balance sheets use stable amount boundaries instead of gap-fragment tables",()=>{
  assert.match(extractor,/inferSpatialLedgerLayout/);
  assert.match(extractor,/spatialLedgerTable/);
  assert.match(extractor,/Mirrored financial statement columns reconstructed from page-family amount boundaries/);
  assert.match(extractor,/repairSpatialPageBoundaries/);
});

test("source-content editing remains disabled while routed exports are available",()=>{
  assert.match(source,/Source-content editing is disabled/);
  assert.doesNotMatch(source,/\+ Add row/);
  assert.doesNotMatch(source,/addFormulaColumn/);
  assert.doesNotMatch(source,/Map &amp; merge up/);
  assert.match(source,/buildGeneralPdfWorkbook/);
  assert.match(source,/buildGeneralPdfDocx/);
  assert.match(source,/buildGeneralPdfText/);
  assert.match(source,/classifyPdfDocument/);
  assert.doesNotMatch(source,/buildGeneralPdfDocument/);
  assert.match(source,/exportRecommended/);
  assert.match(source,/exportLabel/);
  assert.match(source,/Mark review complete/);
});

test("table transcription can be copied, corrected, saved, and exported as CSV or invoice Excel",()=>{
  assert.match(source,/Copy table/);
  assert.match(source,/updateCell/);
  assert.match(source,/updateHeader/);
  assert.match(source,/Save table corrections/);
  assert.match(source,/exportAllTables/);
  assert.match(source,/exportExcel/);
  assert.match(source,/buildGeneralTableCsv/);
  assert.match(source,/buildGeneralTablesCsvArchive/);
  assert.match(exportRoute,/new Set\(\["pdf","csv","xlsx","docx","txt"\]\)/);
  assert.match(documentRoute,/validTranscriptionCorrection/);
  assert.match(documentRoute,/existing table headers and cells/);
  assert.match(documentRoute,/pdf_document\.transcription_corrected/);
  assert.match(exportRoute,/xlsx/);
  assert.match(exportRoute,/docx/);
  assert.match(exportRoute,/txt/);
});

test("review completion is persisted and audited before flagged exports",()=>{
  assert.match(source,/reviewBlocked/);
  assert.match(source,/reviewComplete:true/);
  assert.match(documentRoute,/pdf_document\.review_completed/);
  assert.match(documentRoute,/updates\.reviewedAt=sql`CURRENT_TIMESTAMP`/);
  assert.match(documentRoute,/updates\.reviewedBy=session\.member\.email/);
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
