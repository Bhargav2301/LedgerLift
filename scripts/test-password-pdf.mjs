import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { extractBankStatement } from "../app/pdf-extractor.ts";

const [plainPath, encryptedPath, password] = process.argv.slice(2);
if (!plainPath || !encryptedPath || !password) {
  throw new Error("Usage: npm run test:password-pdf -- <plain.pdf> <encrypted.pdf> <password>");
}

const plainBytes = new Uint8Array(await readFile(plainPath));
const encryptedBytes = new Uint8Array(await readFile(encryptedPath));
const statementName = basename(plainPath);
const original = await extractBankStatement(statementName, plainBytes.slice());

async function expectPasswordFailure(value) {
  await assert.rejects(
    () => extractBankStatement(statementName, encryptedBytes.slice(), value),
    error => /password/i.test(`${error?.name || ""} ${error?.message || ""}`) || error?.code === 1 || error?.code === 2,
  );
}

await expectPasswordFailure(undefined);
await expectPasswordFailure("incorrect-password");
const unlocked = await extractBankStatement(statementName, encryptedBytes.slice(), password);
assert.equal(unlocked.pages, original.pages, "Unlocked PDF page count must match the source PDF");
assert.equal(unlocked.rows.length, original.rows.length, "Unlocked PDF transaction count must match the source PDF");
assert.equal(unlocked.bank, original.bank, "Unlocked PDF bank detection must match the source PDF");

console.log(JSON.stringify({
  file: basename(encryptedPath),
  missingPassword: "rejected",
  incorrectPassword: "rejected",
  correctPassword: "accepted",
  bank: unlocked.bank,
  pages: unlocked.pages,
  rows: unlocked.rows.length,
}));
