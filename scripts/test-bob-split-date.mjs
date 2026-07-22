import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { extractBankStatement } from "../app/pdf-extractor.ts";

const [statementPath,expectationsPathArg]=process.argv.slice(2);
if(!statementPath)throw new Error("Usage: npm run test:bob-split-date -- <statement.pdf> <private-expectations.json>");
const expectationsPath=expectationsPathArg||process.env.BOB_EXPECTATIONS;
if(!expectationsPath)throw new Error("Provide a private expectations file or BOB_EXPECTATIONS.");
const expected=JSON.parse(await readFile(expectationsPath,"utf8"));

const result=await extractBankStatement(basename(statementPath),new Uint8Array(await readFile(statementPath)));
const missingAmounts=result.rows.filter(row=>!row.debit&&!row.credit).length;
const bothAmounts=result.rows.filter(row=>row.debit&&row.credit).length;
const invalidDates=result.rows.filter(row=>!/^\d{2}-\d{2}-\d{2}$/.test(row.date)).length;
const totalDebits=Math.round(result.rows.reduce((sum,row)=>sum+row.debit,0)*100)/100;
const totalCredits=Math.round(result.rows.reduce((sum,row)=>sum+row.credit,0)*100)/100;
const uniqueIds=new Set(result.rows.map(row=>row.id)).size;
assert.equal(result.bank,expected.bank||"Bank of Baroda");
assert.equal(result.pages,expected.pages);
assert.equal(result.scannedPages,expected.scannedPages||0);
assert.equal(result.rows.length,expected.rows,"The brought-forward balance must be excluded and every transaction retained");
assert.equal(uniqueIds,expected.rows,"Every transaction must have a unique row identifier");
assert.equal(totalDebits,expected.totalDebits,"Extracted withdrawals must reconcile to the statement Grand Total");
assert.equal(totalCredits,expected.totalCredits,"Extracted deposits must reconcile to the statement Grand Total");
assert.equal(result.rows.at(-1)?.balance,expected.closingBalance,"The final extracted balance must match the statement closing balance");
assert.equal(missingAmounts,expected.maxMissingAmounts||0,"Every extracted transaction must have a debit or credit amount");
assert.equal(bothAmounts,expected.maxBothAmounts||0,"No transaction may contain both debit and credit amounts");
assert.equal(invalidDates,expected.maxInvalidDates||0,"Every transaction date must retain the statement's DD-MM-YY format");
assert.equal(result.rows.filter(row=>row.validation==="Review").length,expected.maxReviewRows||0,"No extracted rows should require structural review");
assert.equal(result.warnings.length,expected.maxWarnings||0,"The transaction statement and its final summary page should parse without warnings");

console.log(JSON.stringify({file:basename(statementPath),bank:result.bank,pages:result.pages,rows:result.rows.length,debitRows:result.rows.filter(row=>row.debit>0).length,creditRows:result.rows.filter(row=>row.credit>0).length,totalDebits,totalCredits,closingBalance:result.rows.at(-1)?.balance,missingAmounts,bothAmounts,invalidDates,review:result.rows.filter(row=>row.validation==="Review").length,warnings:result.warnings.length}));
