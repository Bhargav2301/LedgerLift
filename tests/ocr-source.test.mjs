import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const route=fs.readFileSync(new URL("../app/api/ocr/route.ts",import.meta.url),"utf8");
const browser=fs.readFileSync(new URL("../app/browser-ocr.ts",import.meta.url),"utf8");
const bank=fs.readFileSync(new URL("../app/pdf-extractor.ts",import.meta.url),"utf8");
const general=fs.readFileSync(new URL("../app/general-pdf-extractor.ts",import.meta.url),"utf8");
const workspace=fs.readFileSync(new URL("../app/workspace-client.tsx",import.meta.url),"utf8");
const pdfTools=fs.readFileSync(new URL("../app/pdf-tools/pdf-tools-client.tsx",import.meta.url),"utf8");

test("OCR API is authenticated, bounded, rate-limited, and retention-free",()=>{
  assert.match(route,/memberSession\(\)/);
  assert.match(route,/rejectOversizedRequest/);
  assert.match(route,/enforceRateLimit/);
  assert.match(route,/retention:\s*"none"/);
  assert.match(route,/PADDLEOCR_BASE_URL/);
  assert.match(route,/PADDLEOCR_AUTH_TOKEN/);
  assert.match(route,/config\.baseUrl && config\.token/);
  assert.match(route,/authorization:\s*`Bearer \$\{config\.token\}`/);
  assert.match(route,/useDocOrientationClassify:\s*true/);
  assert.match(route,/useDocUnwarping:\s*true/);
  assert.match(route,/useTableRecognition:\s*true/);
  const logCalls=[...route.matchAll(/operationalLog\("[^]*?\n\s*\}\);/g)].map(match=>match[0]);
  assert.ok(logCalls.length>=3);
  for(const call of logCalls)assert.doesNotMatch(call,/imageBase64|payload/);
});

test("browser OCR is the explicit fallback and reports progress",()=>{
  assert.match(browser,/paddleAvailable/);
  assert.match(browser,/createPaddleSession/);
  assert.match(browser,/createTesseractSession/);
  assert.match(browser,/rotateAuto:\s*true/);
  assert.match(browser,/blocks:\s*true/);
  assert.match(browser,/worker\.terminate/);
  assert.match(browser,/Tesseract\.PSM\.SPARSE_TEXT/);
  assert.doesNotMatch(browser,/Tesseract\.PSM\.SINGLE_COLUMN/);
});

test("both extraction workspaces invoke OCR only for scan-only pages",()=>{
  assert.match(bank,/if\(chunks\.length<8\)/);
  assert.match(bank,/options\.ocrPage\(page,pageNo\)/);
  assert.match(bank,/OCR text should be verified/);
  assert.match(bank,/rowOcrConfidence/);
  assert.match(bank,/confidence:item\.confidence/);
  assert.match(general,/if\(!chunks\.length\)/);
  assert.match(general,/options\.ocrPage\(page,pageNo\)/);
  assert.match(general,/OCR text requires verification/);
  assert.match(workspace,/createOcrSession/);
  assert.match(workspace,/documentType:"bank-statement"/);
  assert.match(pdfTools,/createOcrSession/);
  assert.match(pdfTools,/ocrPage:async\(page,pageNumber\)/);
});

test("conversion failures distinguish OCR from unsupported native layouts",()=>{
  assert.match(workspace,/OCR did not form transaction rows/);
  assert.match(workspace,/Transaction layout not recognized/);
  assert.match(workspace,/The PDF text is machine-readable/);
});
