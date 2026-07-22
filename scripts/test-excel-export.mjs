import fs from "node:fs/promises";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { buildExcelWorkbook } from "../app/excel-export.ts";

const output=process.argv[2]||"/tmp/ledgerlift-export-qa.xlsx";
const seedRows=[
  {page:1,date:"01-04-2024",narration:"Opening transfer",ref:"REF001",debit:0,credit:250000,balance:250000,confidence:98,validation:"Valid"},
  {page:1,date:"03-04-2024",narration:"Vendor payment",ref:"REF002",debit:45000,credit:0,balance:205000,confidence:97,validation:"Valid"},
  {page:2,date:"28-04-2024",narration:"Client receipt",ref:"REF003",debit:0,credit:125000,balance:330000,confidence:96,validation:"Valid"},
  {page:3,date:"04-05-2024",narration:"Office rent",ref:"REF004",debit:60000,credit:0,balance:270000,confidence:95,validation:"Valid"},
  {page:3,date:"16-05-2024",narration:"Professional fees",ref:"REF005",debit:0,credit:180000,balance:450000,confidence:92,validation:"Valid"},
  {page:4,date:"02-06-2024",narration:"Equipment purchase",ref:"REF006",debit:85000,credit:0,balance:365000,confidence:91,validation:"Review",issue:"Verify narration"},
  {page:4,date:"15-06-2024",narration:"Tax payment",ref:"REF007",debit:30000,credit:0,balance:335000,confidence:96,validation:"Valid"},
  {page:5,date:"30-06-2024",narration:"Quarter-end receipt",ref:"REF008",debit:0,credit:95000,balance:430000,confidence:99,validation:"Valid"},
];
const rows=Array.from({length:176},(_,index)=>{
  const seed=seedRows[index%seedRows.length];
  const cycle=Math.floor(index/seedRows.length);
  const balance=seed.balance+cycle*1250;
  return {...seed,page:Math.floor(index/18)+1,ref:`${seed.ref}-${String(index+1).padStart(3,"0")}`,balance};
});
const bytes=buildExcelWorkbook([{name:"Sample Current Account",bank:"YES Bank",period:"01 Apr–30 Jun 2024",pages:10,rows,scannedPages:0}],{exportedBy:"Export Operator",reviewedBy:"Review Manager",exportFooter:"Verified in LedgerLift"});
await fs.writeFile(output,bytes);
const archive=unzipSync(bytes);
const transactionXml=strFromU8(archive["xl/worksheets/sheet2.xml"]);
const summaryXml=strFromU8(archive["xl/worksheets/sheet1.xml"]);
const monthlyXml=strFromU8(archive["xl/worksheets/sheet3.xml"]);
const topTransactionsXml=strFromU8(archive["xl/worksheets/sheet4.xml"]);
const workbookXml=strFromU8(archive["xl/workbook.xml"]);
const themeXml=strFromU8(archive["xl/theme/theme1.xml"]);
const monthlyChartXml=strFromU8(archive["xl/charts/chart1.xml"]);
const netFlowChartXml=strFromU8(archive["xl/charts/chart2.xml"]);
assert.equal((transactionXml.match(/<row\b/g)||[]).length,179,"Transactions sheet must contain 176 data rows plus title, header, and total");
assert.ok(transactionXml.indexOf("<autoFilter")<transactionXml.indexOf("<mergeCells"),"autoFilter must precede mergeCells in worksheet schema order");
assert.match(transactionXml,/<selection pane="bottomLeft" activeCell="A3" sqref="A3"\/>/);
assert.match(transactionXml,/<c r="H3"[^>]*><v>250000<\/v><\/c>/,"Extracted PDF balance must remain a visible source value");
assert.doesNotMatch(transactionXml,/<c r="H\d+" s="17"><f>/,"Extracted balances must never be replaced by formulas");
assert.equal((transactionXml.match(/<c r="H\d+" s="17"><v>/g)||[]).length,rows.length,"Every extracted PDF balance must remain visible");
assert.match(transactionXml,/<c r="I3"[^>]*><f>N3\+N\(G3\)-N\(F3\)<\/f>/,"First calculated balance must use the statement opening balance");
assert.match(transactionXml,/<c r="I4"[^>]*><f>I3\+N\(G4\)-N\(F4\)<\/f>/,"Subsequent calculated balances must roll forward from the prior calculation");
assert.match(transactionXml,/<c r="J3"[^>]*><f>H3-I3<\/f>/,"Balance difference must compare extracted and calculated values");
assert.match(transactionXml,/<c r="K3"[^>]*t="str"><f>IF\(ABS\(J3\)&lt;=0\.01,&quot;MATCH&quot;,&quot;CHECK&quot;\)<\/f>/,"Balance status must be formula-driven");
assert.match(transactionXml,/<c r="L3"[^>]*t="str"><f>IF\(G3&gt;0,&quot;CR&quot;,IF\(F3&gt;0,&quot;DR&quot;,&quot;&quot;\)\)<\/f>/,"Transaction type must be formula-driven");
assert.match(transactionXml,/<c r="M3"[^>]*t="str"><f>IF\(C3=&quot;&quot;,&quot;Undated&quot;,TEXT\(C3,&quot;mmm yyyy&quot;\)\)<\/f>/,"Month grouping must follow edited transaction dates");
assert.match(transactionXml,/<c r="O3"[^>]*><f>IF\(A3&lt;&gt;A4,H3,0\)<\/f>/,"Extracted closing-balance helper must remain formula-driven");
assert.match(transactionXml,/<c r="P3"[^>]*><f>IF\(A3&lt;&gt;A4,I3,0\)<\/f>/,"Calculated closing-balance helper must remain formula-driven");
assert.equal((transactionXml.match(/<c r="I\d+" s="17"><f>/g)||[]).length,rows.length,"Every transaction must have a calculated verification balance");
assert.equal((transactionXml.match(/<c r="J\d+" s="(?:31|32)"><f>H\d+-I\d+<\/f>/g)||[]).length,rows.length,"Every transaction must compare extracted and calculated balances");
assert.equal((transactionXml.match(/<c r="L\d+"[^>]*t="str"><f>IF\(G\d+&gt;0/g)||[]).length,rows.length,"Every transaction type must use a formula");
assert.equal((transactionXml.match(/<c r="M\d+"[^>]*t="str"><f>IF\(C\d+=&quot;&quot;/g)||[]).length,rows.length,"Every month helper must use a formula");
assert.equal((transactionXml.match(/<c r="O\d+"[^>]*><f>/g)||[]).length,rows.length,"Every extracted closing-balance helper must use a formula");
assert.equal((transactionXml.match(/<c r="P\d+"[^>]*><f>/g)||[]).length,rows.length,"Every calculated closing-balance helper must use a formula");
assert.doesNotMatch(transactionXml,/<c r="[FG]\d+"[^>]*t="inlineStr"><is><t\/?><\/is><\/c>/,"Blank debit and credit cells must be genuinely blank numeric cells");
assert.match(summaryXml,/<c r="C18"[^>]*><f>C16-C17<\/f>/,"Summary must visibly reconcile extracted and calculated closing balances");
assert.match(summaryXml,/<c r="C25"[^>]*><f>IFERROR\(TEXT\(MIN\(&apos;Transactions&apos;!\$C\$3:/,"Summary period must reference transaction dates");
assert.match(summaryXml,/<c r="C29"[^>]*><is><t>Export Operator<\/t><\/is><\/c>/,"Summary must include the editable exporter credit");
assert.match(summaryXml,/<c r="C30"[^>]*><is><t>Review Manager<\/t><\/is><\/c>/,"Summary must include the editable reviewer credit");
assert.match(monthlyXml,/<c r="C3"[^>]*><f>SUMIF\(&apos;Transactions&apos;!\$M\$3:/,"Monthly totals must reference transaction formulas");
assert.match(topTransactionsXml,/<c r="B4"[^>]*><f>IFERROR\(INDEX\(&apos;Transactions&apos;!\$C\$3:/,"Top transactions must remain linked to editable transaction rows");
assert.match(monthlyChartXml,/<c:f>'Monthly Analysis'!\$C\$3:/,"Credit chart series must reference formula-backed monthly cells");
assert.match(monthlyChartXml,/<c:f>'Monthly Analysis'!\$D\$3:/,"Debit chart series must reference formula-backed monthly cells");
assert.match(netFlowChartXml,/<c:f>'Monthly Analysis'!\$E\$3:/,"Net-flow chart must reference formula-backed monthly cells");
assert.match(workbookXml,/<calcPr[^>]*calcMode="auto"[^>]*fullCalcOnLoad="1"[^>]*forceFullCalc="1"\/>/,"Workbook must force automatic recalculation on open");
assert.doesNotMatch(themeXml,/<a:(?:fillStyleLst|lnStyleLst|effectStyleLst|bgFillStyleLst)\/>/,"Theme style lists cannot be empty");
assert.equal((themeXml.match(/<a:effectStyle>/g)||[]).length,3,"Theme must contain three effect styles");
console.log(JSON.stringify({output,bytes:bytes.length,rows:rows.length,worksheetRows:179,visibleExtractedBalances:rows.length,formulaVerificationBalances:rows.length,formulaBoundTypes:rows.length,formulaBoundMonths:rows.length,schemaOrder:"valid",theme:"complete"}));
