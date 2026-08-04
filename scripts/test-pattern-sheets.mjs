import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { buildExcelWorkbook } from "../app/excel-export.ts";
import { analyzeTransactionPatterns } from "../app/transaction-patterns.ts";

function assertWellFormedTagNesting(xml,name){
  const stack=[];
  const tags=xml.match(/<[^>]+>/g)||[];
  for(const tag of tags){
    if(tag.startsWith("<?")||tag.startsWith("<!")||tag.endsWith("/>"))continue;
    const closing=tag.startsWith("</");
    const match=tag.match(/^<\/?([A-Za-z_][\w:.-]*)/);
    if(!match)continue;
    const tagName=match[1];
    if(closing){
      const opening=stack.pop();
      assert.equal(opening,tagName,`${name} closes <${tagName}> while <${opening||"none"}> is open`);
    }else stack.push(tagName);
  }
  assert.deepEqual(stack,[],`${name} has unclosed XML tags`);
}

const rows=[
  {page:1,date:"01-04-2025",narration:"RECURRING CREDIT SYNTHETIC ENTITY",ref:"",debit:0,credit:1000,balance:1000,confidence:98,validation:"Valid"},
  {page:2,date:"01-05-2025",narration:"RECURRING CREDIT SYNTHETIC ENTITY",ref:"",debit:0,credit:1000,balance:2000,confidence:98,validation:"Valid"},
  {page:3,date:"01-06-2025",narration:"RECURRING CREDIT SYNTHETIC ENTITY",ref:"",debit:0,credit:1000,balance:3000,confidence:98,validation:"Valid"},
  {page:3,date:"03-06-2025",narration:"CASH DEPOSIT TEST BRANCH",ref:"",debit:0,credit:250,balance:3250,confidence:97,validation:"Valid"},
  {page:4,date:"04-06-2025",narration:"UPI TEST ONLINE PAYMENT",ref:"",debit:50.25,credit:0,balance:3199.75,confidence:97,validation:"Valid"},
  {page:4,date:"05-06-2025",narration:"SYNTHETIC INTEREST CREDIT",ref:"INT",debit:0,credit:10,balance:3209.75,confidence:97,validation:"Valid"},
];
const definitions=analyzeTransactionPatterns(rows);
assert.equal(definitions.find(item=>item.id==="recurring")?.matches.length,3);
assert.equal(definitions.find(item=>item.id==="cash")?.matches.length,5);
assert.match(definitions.find(item=>item.id==="cash")?.matches.find(item=>item.index===4)?.reason||"",/candidate/i);
assert.equal(definitions.find(item=>item.id==="interest_credits")?.matches.length,1);

const workbook=buildExcelWorkbook([{name:"Pattern statement",bank:"Sample Bank",period:"Apr–Jun 2025",pages:4,rows}],{},{
  analysisSheets:["recurring","cash","interest_credits"],
});
if(process.argv[2])await fs.writeFile(process.argv[2],workbook);
const archive=unzipSync(workbook),workbookXml=strFromU8(archive["xl/workbook.xml"]);
assert.match(workbookXml,/Recurring Transactions/);
assert.match(workbookXml,/Cash &amp; No-Cheque/);
assert.match(workbookXml,/Interest Credits/);
const recurring=strFromU8(archive["xl/worksheets/sheet5.xml"]),cash=strFromU8(archive["xl/worksheets/sheet6.xml"]);
assert.match(recurring,/<autoFilter ref="A2:I5"\/>/);
assert.match(recurring,/<f>&apos;Transactions&apos;!A3<\/f>/,"Pattern sheets must remain linked to source transaction cells");
assert.match(recurring,/<f>IF\(&apos;Transactions&apos;!D3=&quot;&quot;,&quot;&quot;,&apos;Transactions&apos;!D3\)<\/f>/,"Blank references must remain blank instead of recalculating to zero");
assert.match(cash,/electronic narration means this is only a cash candidate/);
assert.equal(Object.keys(archive).filter(name=>/^xl\/worksheets\/sheet\d+\.xml$/.test(name)).length,7);
for(const [name,bytes] of Object.entries(archive).filter(([name])=>name.endsWith(".xml"))){
  assertWellFormedTagNesting(strFromU8(bytes),name);
}
console.log(JSON.stringify({recurringRows:3,cashRows:5,optionalSheets:3,formulaLinked:true}));
