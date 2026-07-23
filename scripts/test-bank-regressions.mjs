import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import {
  DEBIT_HEADER_RE,
  identifyBank,
  parseStatementPage,
  reconcileRunningBalances,
} from "../app/pdf-extractor.ts";
import { buildExcelWorkbook } from "../app/excel-export.ts";

const chunk=(text,x,y,width=Math.max(18,text.length*6))=>({text,x,y,width});
const header=[
  chunk("Txn Date",50,700,48),
  chunk("Particulars",150,700,62),
  chunk("Withdraws",350,700,58),
  chunk("Deposit",450,700,46),
  chunk("Balance",550,700,46),
];

for(const label of ["DEBIT","DEBITS","WITHDRAW","WITHDRAWS","WITHDRAWAL","WITHDRAWALS","WITHDRAWAL AMT"]){
  assert.match(label.replace(/[^A-Za-z]/g,""),DEBIT_HEADER_RE,`${label} must map to debit_amount`);
}
assert.doesNotMatch("DEPOSIT",DEBIT_HEADER_RE);
assert.equal(identifyBank("CANARA BANK Account 2424261005211","statement.pdf"),"Canara Bank");

const canaraPage=[
  chunk("CANARA BANK",30,760,80),
  chunk("Account 2424261005211",30,740,130),
  ...header,
  chunk("05-APR-25",50,650,58),
  chunk("OVERDRAFT INTEREST",150,650,116),
  chunk("175.96",350,650,38),
  chunk("-1,949,331.19",550,650,82),
];
const canara=parseStatementPage(canaraPage,1,680,"canara-regression");
assert.equal(canara.rows.length,1);
assert.equal(canara.rows[0].date,"05-APR-25");
assert.equal(canara.rows[0].debit,175.96);
assert.equal(canara.rows[0].credit,0);
assert.equal(canara.rows[0].balance,-1949331.19);

const persisted=JSON.parse(JSON.stringify(canara.rows[0]));
assert.equal(persisted.debit,175.96,"JSON persistence must preserve the parsed Canara debit");
assert.equal(persisted.credit,0);

const mismatched=[
  {...canara.rows[0],id:"previous",balance:-1949000,debit:0,credit:0,accountBoundary:true},
  {...canara.rows[0],id:"current",debit:175.96,credit:0,balance:-1949331.19,accountBoundary:false},
];
reconcileRunningBalances(mismatched);
assert.equal(mismatched[1].debit,175.96,"A failed balance reconciliation must not erase the parsed debit");
assert.equal(mismatched[1].credit,0);
assert.equal(mismatched[1].validation,"Review");
assert.match(mismatched[1].issue||"",/Running balance mismatch/);

const broughtForward=parseStatementPage([
  ...header,
  chunk("01-APR-25",50,650,58),
  chunk("B/F",150,650,24),
  chunk("1,000.00",550,650,48),
  chunk("02-APR-25",50,610,58),
  chunk("SERVICE CHARGE",150,610,92),
  chunk("10.00",350,610,30),
  chunk("990.00",550,610,40),
],1,680,"opening-balance-regression");
assert.equal(broughtForward.rows.length,1,"A genuine B/F opening row must be excluded");
assert.equal(broughtForward.rows[0].debit,10);

const bForwardNarration=parseStatementPage([
  ...header,
  chunk("03-APR-25",50,650,58),
  chunk("B/F ADJUSTMENT",150,650,88),
  chunk("25.00",350,650,30),
  chunk("965.00",550,650,40),
],1,680,"bf-transaction-regression");
assert.equal(bForwardNarration.rows.length,1,"A dated B/F-labelled transaction with an amount must be retained");
assert.equal(bForwardNarration.rows[0].debit,25);

const workbook=buildExcelWorkbook([{
  name:"Canara 2424261005211",
  bank:"Canara Bank",
  period:"05-APR-25",
  pages:1,
  rows:canara.rows,
  scannedPages:0,
}],{exportedBy:"Regression",reviewedBy:"Regression"});
const transactionXml=strFromU8(unzipSync(workbook)["xl/worksheets/sheet2.xml"]);
assert.match(transactionXml,/<c r="F3"[^>]*><v>175\.96<\/v><\/c>/,"Excel must retain the Canara debit");
assert.doesNotMatch(transactionXml,/<c r="G3"[^>]*><v>175\.96<\/v><\/c>/,"Excel must not move the Canara debit to credit");

const [reviewSource,persistenceSource]=await Promise.all([
  readFile(new URL("../app/workspace-client.tsx",import.meta.url),"utf8"),
  readFile(new URL("../app/api/conversions/route.ts",import.meta.url),"utf8"),
]);
assert.match(reviewSource,/rows:result\.rows/,"The review state must receive extracted rows without amount remapping");
assert.match(reviewSource,/value=\{editing\.debit\}/,"The review editor must bind directly to the persisted debit");
assert.match(persistenceSource,/rowsJson:JSON\.stringify\(payload\.rows\|\|\[\]\)/,"Conversion creation must persist the extracted debit unchanged");
assert.match(persistenceSource,/updates\.rowsJson=JSON\.stringify\(payload\.rows\)/,"Conversion edits must persist reviewed rows unchanged");

console.log(JSON.stringify({
  bank:"Canara Bank",
  account:"2424261005211",
  date:"05-APR-25",
  debit:canara.rows[0].debit,
  credit:canara.rows[0].credit,
  balance:canara.rows[0].balance,
  openingBalanceExcluded:true,
  bfTransactionRetained:true,
  persistence:"preserved",
  review:"bound",
  excel:"preserved",
}));
