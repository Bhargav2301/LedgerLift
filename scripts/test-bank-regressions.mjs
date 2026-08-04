import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import {
  DEBIT_HEADER_RE,
  BALANCE_HEADER_RE,
  identifyBank,
  parseStatementPage,
  reconcileRunningBalances,
} from "../app/pdf-extractor.ts";
import { buildExcelWorkbook } from "../app/excel-export.ts";

const chunk=(text,x,y,width=Math.max(18,text.length*6))=>({text,x,y,width});
const ocrChunk=(text,x,y,width=Math.max(18,text.length*6),confidence=96)=>({text,x,y,width,confidence});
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
for(const label of ["BALANCE","BALANCE AMOUNT","BALANCE AMT","AVAILABLE BALANCE","RUNNING BALANCE","LEDGER BALANCE","CURRENT BALANCE","BALANCE AMOUNT INR"]){
  assert.match(label.replace(/[^A-Za-z]/g,""),BALANCE_HEADER_RE,`${label} must map to running_balance`);
}
assert.doesNotMatch("DEPOSIT",DEBIT_HEADER_RE);
assert.equal(identifyBank("CANARA BANK Account 9999999999999","statement.pdf"),"Canara Bank");
assert.equal(
  identifyBank("Ujjivan Small Finance Bank Limited UPI/CR/123/ICICI BANK","Vajram statement.pdf"),
  "Ujjivan Small Finance Bank",
  "The issuer must outrank counterparty-bank names inside transaction narration",
);

const ujjivanBalanceAmount=parseStatementPage([
  chunk("Date",35.44,506.32,21.12),
  chunk("Particular",128.89,506.32,42.23),
  chunk("Chq./Ref.no.",242.93,506.32,56.14),
  chunk("Withdrawal",332.77,506.32,49.45),
  chunk("Deposit",427.55,506.32,33.9),
  chunk("Balance Amount",494.82,506.32,73.37),
  chunk("01-04-25",18.53,482.32,42.23),
  chunk("UPI/DR/509155868371/NETHRA",75.37,482.32,139),
  chunk("S8224728",242.93,482.32,40),
  chunk("645.00",365.1,482.32,31),
  chunk("116299.76",519.2,482.32,48),
],1,595,"ujjivan-balance-amount");
assert.equal(ujjivanBalanceAmount.rows.length,1,"Balance Amount must map as a running-balance header");
assert.deepEqual(
  [ujjivanBalanceAmount.rows[0].debit,ujjivanBalanceAmount.rows[0].credit,ujjivanBalanceAmount.rows[0].balance],
  [645,0,116299.76],
  "Ujjivan split debit/credit columns must remain structurally mapped",
);

const ujjivanSplitPageOne=parseStatementPage([
  chunk("Date",35,700,22),chunk("Particular",129,700,43),chunk("Chq./Ref.no.",243,700,56),
  chunk("Withdrawal",333,700,50),chunk("Deposit",428,700,34),chunk("Balance Amount",495,700,73),
  chunk("03-05-25",26,650,40),chunk("Prior transaction",74,650,86),chunk("S1000001",230,650,46),chunk("100.00",368,650,31),chunk("1,000.00",526,650,47),
  chunk("04-05-",31,600,29),chunk("Split transaction",74,600,88),chunk("S1000002",230,600,46),chunk("250.00",455,600,31),chunk("1,250.00",526,600,47),
],1,595,"ujjivan-split-date");
assert.equal(ujjivanSplitPageOne.rows.length,2,"A transaction whose two-digit year wraps to the next page must not be merged into the prior row");
assert.equal(ujjivanSplitPageOne.rows[1].date,"04-05-25");
assert.deepEqual([ujjivanSplitPageOne.rows[1].debit,ujjivanSplitPageOne.rows[1].credit,ujjivanSplitPageOne.rows[1].balance],[0,250,1250]);

const ujjivanSplitPageTwo=parseStatementPage([
  chunk("Date",35,700,22),chunk("Particular",129,700,43),chunk("Chq./Ref.no.",243,700,56),
  chunk("Withdrawal",333,700,50),chunk("Deposit",428,700,34),chunk("Balance Amount",495,700,73),
  chunk("25",40,684,11),chunk("536/S",74,684,26),
  chunk("05-05-25",26,650,40),chunk("Next transaction",74,650,82),chunk("S1000003",230,650,46),chunk("50.00",368,650,26),chunk("1,200.00",526,650,47),
],2,595,"ujjivan-leading-continuation",ujjivanSplitPageOne.header);
assert.equal(ujjivanSplitPageTwo.rows.length,1);
assert.equal(ujjivanSplitPageTwo.leadingContinuation,"536/S","The leading narration fragment must be exposed for stitching to the preceding row");
assert.doesNotMatch(ujjivanSplitPageTwo.rows[0].narration,/536\/S|\b25\b/,"A page-leading continuation must not contaminate the next transaction");

const canaraPage=[
  chunk("CANARA BANK",30,760,80),
  chunk("Account 9999999999999",30,740,130),
  ...header,
  chunk("05-APR-25",50,650,58),
  chunk("OVERDRAFT INTEREST",150,650,116),
  chunk("123.45",350,650,38),
  chunk("-1,000.00",550,650,62),
];
const canara=parseStatementPage(canaraPage,1,680,"canara-regression");
assert.equal(canara.rows.length,1);
assert.equal(canara.rows[0].date,"05-APR-25");
assert.equal(canara.rows[0].debit,123.45);
assert.equal(canara.rows[0].credit,0);
assert.equal(canara.rows[0].balance,-1000);

const persisted=JSON.parse(JSON.stringify(canara.rows[0]));
assert.equal(persisted.debit,123.45,"JSON persistence must preserve the parsed Canara debit");
assert.equal(persisted.credit,0);

const mismatched=[
  {...canara.rows[0],id:"previous",balance:-800,debit:0,credit:0,accountBoundary:true},
  {...canara.rows[0],id:"current",debit:123.45,credit:0,balance:-1000,accountBoundary:false},
];
reconcileRunningBalances(mismatched);
assert.equal(mismatched[1].debit,123.45,"A failed balance reconciliation must not erase the parsed debit");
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

const accountSummary=parseStatementPage([
  chunk("Relationship Summary",30,760,120),
  chunk("MY ACCOUNTS",30,720,80),
  chunk("Account Summary",240,680,90),
  chunk("Transaction Accounts",30,640,120),
  chunk("335,842.91",420,640,70),
],1,595,"sbi-account-summary");
assert.equal(accountSummary.rows.length,0);
assert.equal(accountSummary.warning,"","A non-transaction account-summary cover page must not be reported as a failed transaction page");

const sbiHeaderlessTextLayer=parseStatementPage([
  chunk("Balance",514.4,686,36.1),
  chunk("WDL TFR",138,657.2,35.6),
  chunk("01/04/2025",27.5,650,40),
  chunk("01/04/2025",82.5,650,40),
  chunk("UPI/DR/549298826718/INNOVATI/",138,647.8,124.9),
  chunk("-",303.7,650,2.7),
  chunk("522.00",355.3,650,24.5),
  chunk("-",446.2,650,2.7),
  chunk("3,264.05",514.4,650,31.1),
  chunk("MALLESWARAM (BENGALURU)",138,617.1,119.6),
  chunk("DEP TFR",138,607.2,34.2),
  chunk("01/04/2025",27.5,600,40),
  chunk("01/04/2025",82.5,600,40),
  chunk("UPI/CR/509126268575/INNOVATI/",138,597.8,124.9),
  chunk("-",303.7,600,2.7),
  chunk("-",366.2,600,2.7),
  chunk("402.00",435.3,600,24.5),
  chunk("3,666.05",514.4,600,31.1),
  chunk("WDL TFR",138,557.2,35.6),
  chunk("03/04/2025",27.5,550,40),
  chunk("03/04/2025",82.5,550,40),
  chunk("SWIGGY PAYMENT",138,547.8,82),
  chunk("123456",288,550,42),
  chunk("557.00",355.3,550,24.5),
  chunk("-",446.2,550,2.7),
  chunk("3,109.05",514.4,550,31.1),
],1,595,"sbi-headerless-text-layer");
assert.equal(sbiHeaderlessTextLayer.rows.length,3,"Stable dated row geometry must recover transaction columns when white header text is absent from the PDF text layer");
assert.deepEqual(sbiHeaderlessTextLayer.rows.map(row=>[row.debit,row.credit,row.balance]),[
  [522,0,3264.05],
  [0,402,3666.05],
  [557,0,3109.05],
]);
assert.match(sbiHeaderlessTextLayer.rows[0].narration,/INNOVATI/);
assert.match(sbiHeaderlessTextLayer.rows[0].narration,/MALLESWARAM \(BENGALURU\)/,"The final wrapped narration line must stay with the preceding transaction");
assert.doesNotMatch(sbiHeaderlessTextLayer.rows[0].narration,/DEP TFR/,"The following transaction label must not attach to the preceding narration");
assert.doesNotMatch(sbiHeaderlessTextLayer.rows[1].narration,/MALLESWARAM/,"Wrapped narration must not spill into the following transaction");
assert.match(sbiHeaderlessTextLayer.rows[1].narration,/DEP TFR/);
assert.doesNotMatch(sbiHeaderlessTextLayer.rows[2].narration,/123456/,"Cheque/reference values must not leak into narration");
assert.equal(sbiHeaderlessTextLayer.rows[2].ref,"123456","The inferred reference column must remain exportable");

const sbiSparseOcr=parseStatementPage([
  ocrChunk("Post Date",40,700,48),ocrChunk("Value Date",105,700,54),ocrChunk("Description",185,700,66),
  ocrChunk("Debit",385,700,34),ocrChunk("Credit",455,700,36),ocrChunk("Balance",522,700,44),
  ocrChunk("24-08-2025",40,650,62),ocrChunk("24-08-2025",105,650,62),ocrChunk("DEP TFR",185,650,45,44),
  ocrChunk("UPI/CR/123456789012/SBI",185,636,128),ocrChunk("1,10,000.00",455,650,62),ocrChunk("2,62,688.44",522,650,68),ocrChunk("CR",558,636,16),
  ocrChunk("30-08-2025",40,610,62),ocrChunk("30-08-2025",105,610,62),ocrChunk("CAS CHQ XFER WD",185,610,96),
  ocrChunk("584912",310,610,36),ocrChunk("1,25,000.00",385,610,62),ocrChunk("1,37,688.44",522,610,68),ocrChunk("CR",558,596,16),
],1,595,"sbi-sparse-ocr");
assert.equal(sbiSparseOcr.rows.length,2,"Sparse-position OCR must preserve every dated SBI transaction row");
assert.deepEqual(sbiSparseOcr.rows.map(row=>[row.debit,row.credit,row.balance]),[[0,110000,262688.44],[125000,0,137688.44]]);
assert.equal(sbiSparseOcr.rows.filter(row=>row.validation==="Review").length,0,"One weak narration token must not flag every value when row geometry and running balances agree");

const iciciHeader=[
  chunk("Transaction",75,704,64),
  chunk("Date",90,692,28),
  chunk("Cheque Number",160,700,82),
  chunk("Transaction Remarks",260,700,120),
  chunk("Withdrawal",410,704,68),
  chunk("Amount (INR)",410,692,74),
  chunk("Deposit",490,704,46),
  chunk("Amount (INR)",490,692,74),
  chunk("Balance",570,704,48),
  chunk("(INR)",575,692,28),
];
const iciciDottedDate=parseStatementPage([
  ...iciciHeader,
  chunk("1",30,650,10),
  chunk("01.04.2025",90,650,64),
  chunk("Synthetic debit",260,650,86),
  chunk("4,000.00",410,650,50),
  chunk("19,074.98",570,650,56),
],1,650,"icici-dotted-date");
assert.equal(iciciDottedDate.rows.length,1,"ICICI dotted dates must anchor transaction rows");
assert.equal(iciciDottedDate.rows[0].date,"01.04.2025");
assert.equal(iciciDottedDate.rows[0].debit,4000);
assert.equal(iciciDottedDate.rows[0].balance,19074.98);

const iciciWrappedRows=parseStatementPage([
  ...iciciHeader,
  chunk("1",30,650,10),
  chunk("16.04.2025",90,650,64),
  chunk("NACH trxn ACH/BDECS-",260,650,130),
  chunk("AECGAH/ICIC9000000007059045/TXYY201136",260,625,230),
  chunk("3,550.00",410,650,50),
  chunk("48,269.42",570,650,56),
  chunk("2",30,610,10),
  chunk("16.04.2025",90,610,64),
  chunk("Next transaction",260,610,90),
  chunk("20,000.00",410,610,56),
  chunk("28,269.42",570,610,56),
  chunk("Dial your Bank 1800-1080",260,575,140),
],1,650,"icici-wrapped-row");
assert.equal(iciciWrappedRows.rows.length,2);
assert.match(iciciWrappedRows.rows[0].narration,/AECGAH\/ICIC9000000007059045/,"Wrapped ICICI remarks must stay with their dated row");
assert.doesNotMatch(iciciWrappedRows.rows[1].narration,/AECGAH|1800-1080/,"Wrapped remarks and footer text must not leak into the next row");
assert.equal(iciciWrappedRows.rows[1].ref,"","ICICI footer phone numbers must not become transaction references");

const iciciDirectionAmountHeader=[
  chunk("No.",8,704,21),
  chunk("Transaction",38,704,66),
  chunk("ID",58,692,16),
  chunk("Value Date",106,704,66),
  chunk("Txn Posted Date",199,704,102),
  chunk("ChequeNo.",337,704,69),
  chunk("Description",518,704,72),
  chunk("Cr/Dr",695,704,33),
  chunk("Transaction",745,704,74),
  chunk("Amount(INR)",739,692,80),
  chunk("Available",842,704,57),
  chunk("Balance(INR",822,692,77),
  chunk(")",895,680,4),
];
const wrappedNegativeBalance=(main,tail,y)=>[
  chunk("-",895,y+14,4),
  chunk(main,826,y,73),
  chunk(tail,892,y-14,7),
];
const iciciDirectionAmount=parseStatementPage([
  ...iciciDirectionAmountHeader,
  chunk("1",15,650,7),
  chunk("S39567246",40,657,61),
  chunk("01/01/2026",109,657,60),
  chunk("01/01/2026 10:34:29 AM",184,657,132),
  chunk("-",370,650,4),
  chunk("MMT/IMPS/600124886511/IMPS/GOOGLEINDI/Ax",417,657,273),
  chunk("is Bank",417,643,39),
  chunk("CR",704,650,15),
  chunk("3,850.00",780,650,39),
  ...wrappedNegativeBalance("1,76,13,805.6","3",650),
  chunk("2",15,590,7),
  chunk("S39787094",40,597,61),
  chunk("01/01/2026",109,597,60),
  chunk("01/01/2026 10:56:27 AM",184,597,132),
  chunk("-",370,590,4),
  chunk("MMT/IMPS/600124954824/IMPS/GOOGLEINDI/Ax",417,597,273),
  chunk("is Bank",417,583,39),
  chunk("CR",704,590,15),
  chunk("1,147.00",780,590,39),
  ...wrappedNegativeBalance("1,76,12,658.6","3",590),
  chunk("3",15,530,7),
  chunk("M3248027",42,530,57),
  chunk("01/01/2026",109,537,60),
  chunk("01/01/2026 01:41:49 PM",184,530,132),
  chunk("1659",358,530,27),
  chunk("CLG/INTAS PHARMACEUTICALS L/HSB",417,530,223),
  chunk("DR",704,530,15),
  chunk("88,578.00",775,530,45),
  ...wrappedNegativeBalance("1,77,01,236.6","3",530),
],1,900,"icici-direction-amount");
assert.equal(iciciDirectionAmount.rows.length,3,"ICICI amount-plus-direction layouts must map transaction rows");
assert.deepEqual(
  iciciDirectionAmount.rows.map(row=>[row.debit,row.credit,row.balance]),
  [
    [0,3850,-17613805.63],
    [0,1147,-17612658.63],
    [88578,0,-17701236.63],
  ],
  "Cr/Dr must route the single transaction amount and wrapped negative balances must be reconstructed",
);
assert.match(iciciDirectionAmount.rows[0].narration,/GOOGLEINDI\/Ax is Bank/,"Description text must use the full description column");
assert.deepEqual(iciciDirectionAmount.rows.map(row=>row.validation),["Valid","Valid","Valid"]);

const iciciSameDayDisplayOrder=[
  {...iciciDottedDate.rows[0],id:"icici-prior",date:"16.09.2025",debit:0,credit:127.5,balance:76239.25,accountBoundary:true},
  {...iciciDottedDate.rows[0],id:"icici-charge",date:"17.09.2025",debit:540,credit:0,balance:72699.25,issue:"Running balance mismatch",validation:"Review",confidence:82},
  {...iciciDottedDate.rows[0],id:"icici-rent",date:"17.09.2025",debit:3000,credit:0,balance:73239.25,issue:"Running balance mismatch",validation:"Review",confidence:82},
  {...iciciDottedDate.rows[0],id:"icici-next",date:"22.09.2025",debit:0,credit:52,balance:72751.25,issue:"Running balance mismatch",validation:"Review",confidence:82},
];
reconcileRunningBalances(iciciSameDayDisplayOrder);
assert.deepEqual(iciciSameDayDisplayOrder.map(row=>row.validation),["Valid","Valid","Valid","Valid"],"Same-day ICICI display order must not create false balance warnings");
assert.equal(iciciSameDayDisplayOrder[1].debit,540,"Source transaction order and debit values must remain unchanged");
assert.equal(iciciSameDayDisplayOrder[2].debit,3000,"The validation repair must not reorder source transactions");

const iciciWorkbook=buildExcelWorkbook([{
  name:"ICICI synthetic dotted dates",
  bank:"ICICI Bank",
  period:"01.04.2025 - 01.04.2025",
  pages:1,
  rows:iciciDottedDate.rows,
  scannedPages:0,
}],{exportedBy:"Regression",reviewedBy:"Regression"});
const iciciWorkbookFiles=unzipSync(iciciWorkbook);
const iciciTransactionXml=strFromU8(iciciWorkbookFiles["xl/worksheets/sheet2.xml"]);
const iciciMonthlyXml=strFromU8(iciciWorkbookFiles["xl/worksheets/sheet3.xml"]);
assert.match(iciciTransactionXml,/<c r="C3"[^>]*><v>\d+<\/v><\/c>/,"ICICI dotted dates must export as sortable Excel dates");
assert.match(iciciMonthlyXml,/<v>Apr 2025<\/v>/,"ICICI dotted dates must feed the monthly analysis");

const workbook=buildExcelWorkbook([{
  name:"Canara synthetic overdraft",
  bank:"Canara Bank",
  period:"05-APR-25",
  pages:1,
  rows:canara.rows,
  scannedPages:0,
}],{exportedBy:"Regression",reviewedBy:"Regression"});
const transactionXml=strFromU8(unzipSync(workbook)["xl/worksheets/sheet2.xml"]);
assert.match(transactionXml,/<c r="F3"[^>]*><v>123\.45<\/v><\/c>/,"Excel must retain the Canara debit");
assert.doesNotMatch(transactionXml,/<c r="G3"[^>]*><v>123\.45<\/v><\/c>/,"Excel must not move the Canara debit to credit");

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
  account:"synthetic-overdraft",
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
