import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { extractBankStatement } from "../app/pdf-extractor.ts";

const folder = process.argv[2] || process.env.SAMPLE_PDF_DIR;
if (!folder) throw new Error("Provide the sample PDF folder as the first argument or SAMPLE_PDF_DIR.");
const manifestPath = process.argv[3] || process.env.NEW_SAMPLE_MANIFEST;
if (!manifestPath) throw new Error("Provide a private regression manifest as the second argument or NEW_SAMPLE_MANIFEST.");
const cases = JSON.parse(await readFile(manifestPath, "utf8"));
if (!Array.isArray(cases) || !cases.length) throw new Error("The private regression manifest contains no cases.");

let failed = false;
const totals = { files: cases.length, passed: 0, unreadable: 0, rows: 0, debitRows: 0, creditRows: 0, missingAmounts: 0, review: 0, scannedPages: 0 };
for (const [file, rows, debitRows, creditRows, maxMissing, maxReview, scannedPages = 0] of cases) {
  let result;
  try{result=await extractBankStatement(file,new Uint8Array(await readFile(join(folder,file))));}
  catch(error){failed=true;totals.unreadable++;console.log(JSON.stringify({file,pass:false,unreadable:true,error:error instanceof Error?error.message:String(error)}));continue;}
  const actual = {
    rows: result.rows.length,
    debitRows: result.rows.filter(row => row.debit > 0).length,
    creditRows: result.rows.filter(row => row.credit > 0).length,
    missingAmounts: result.rows.filter(row => !row.debit && !row.credit).length,
    bothAmounts: result.rows.filter(row => row.debit > 0 && row.credit > 0).length,
    review: result.rows.filter(row => row.validation === "Review").length,
    scannedPages: result.scannedPages,
  };
  const pass = actual.rows === rows && actual.debitRows === debitRows && actual.creditRows === creditRows
    && actual.missingAmounts <= maxMissing && actual.bothAmounts === 0 && actual.review <= maxReview && actual.scannedPages === scannedPages;
  console.log(JSON.stringify({ file, pass, ...actual }));
  failed ||= !pass;
  if(pass)totals.passed++;
  for (const key of ["rows", "debitRows", "creditRows", "missingAmounts", "review", "scannedPages"]) totals[key] += actual[key];
}
console.log(JSON.stringify({ total: true, pass: !failed, ...totals }));
if (failed) process.exitCode = 1;
