import { readFile, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { extractBankStatement } from "../app/pdf-extractor.ts";

const folder = process.argv[2];
if (!folder) throw new Error("Usage: node --experimental-strip-types scripts/benchmark-extractor.mjs <pdf-folder>");

for (const name of (await readdir(folder)).filter((file) => file.toLowerCase().endsWith(".pdf")).sort()) {
  try {
    const bytes = await readFile(join(folder, name));
    const result = await extractBankStatement(name, new Uint8Array(bytes));
    const debit = result.rows.reduce((sum, row) => sum + row.debit, 0);
    const credit = result.rows.reduce((sum, row) => sum + row.credit, 0);
    const review = result.rows.filter((row) => row.validation === "Review").length;
    console.log(JSON.stringify({ file: basename(name), bank: result.bank, pages: result.pages, nativePages: result.nativePages, scannedPages: result.scannedPages, rows: result.rows.length, review, debit: debit.toFixed(2), credit: credit.toFixed(2), warnings: result.warnings.length }));
  } catch (error) {
    console.log(JSON.stringify({ file: basename(name), error: String(error) }));
  }
}
