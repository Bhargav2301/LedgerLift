import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { extractBankStatement } from "../app/pdf-extractor.ts";

const folder = process.argv[2] || process.env.SAMPLE_PDF_DIR;
if (!folder) throw new Error("Provide the sample PDF folder as the first argument or SAMPLE_PDF_DIR.");
const manifestPath = process.argv[3] || process.env.SAMPLE_CORPUS_MANIFEST;
const cases = manifestPath
  ? JSON.parse(await readFile(manifestPath, "utf8"))
  : (await readdir(folder)).filter(file => file.toLowerCase().endsWith(".pdf")).sort().map(file => ({ file, minRows: 0 }));
if (!Array.isArray(cases) || !cases.length) throw new Error("No PDF regression cases were found.");

let failed = false;
for (const expected of cases) {
  const bytes = await readFile(join(folder, expected.file));
  const result = await extractBankStatement(expected.file, new Uint8Array(bytes));
  const debitRows = result.rows.filter(row => row.debit > 0).length;
  const creditRows = result.rows.filter(row => row.credit > 0).length;
  const missingAmounts = result.rows.filter(row => !row.debit && !row.credit).length;
  const balanceMismatches = result.rows.slice(1).filter((row, index) => {
    const previous = result.rows[index];
    return previous.balance && row.balance && Math.abs(previous.balance + row.credit - row.debit - row.balance) > 0.11;
  }).length;
  const review = result.rows.filter(row => row.validation === "Review").length;
  const pass = (!expected.bank || result.bank === expected.bank)
    && (expected.pages === undefined || result.pages === expected.pages)
    && result.pages > 0 && result.rows.length >= (expected.minRows || 0)
    && (expected.exactRows === undefined || result.rows.length === expected.exactRows)
    && (expected.scannedPages === undefined || result.scannedPages === expected.scannedPages)
    && (expected.minDebitRows === undefined || debitRows >= expected.minDebitRows)
    && (expected.minCreditRows === undefined || creditRows >= expected.minCreditRows)
    && (expected.maxMissingAmounts === undefined || missingAmounts <= expected.maxMissingAmounts)
    && (expected.maxBalanceMismatches === undefined || balanceMismatches <= expected.maxBalanceMismatches)
    && (expected.maxReviewRows === undefined || review <= expected.maxReviewRows)
    && (expected.maxWarnings === undefined || result.warnings.length <= expected.maxWarnings);
  console.log(JSON.stringify({ file: expected.file, pass, bank: result.bank, pages: result.pages, nativePages: result.nativePages, scannedPages: result.scannedPages, rows: result.rows.length, debitRows, creditRows, missingAmounts, balanceMismatches, review, warnings: result.warnings.length }));
  failed ||= !pass;
}

if (failed) process.exitCode = 1;
