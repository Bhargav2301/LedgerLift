import type { OcrPageProcessor } from "./ocr-types";

export type ExtractedTransaction = {
  id: string; page: number; date: string; valueDate: string; narration: string; ref: string;
  debit: number; credit: number; balance: number; confidence: number;
  validation: "Valid" | "Review"; issue?: string; source?: string; accountBoundary?: boolean;
};
export type ExtractionResult = {
  rows: ExtractedTransaction[];
  pages: number;
  bank: string;
  nativePages: number;
  scannedPages: number;
  ocrPages: number;
  ocrEngine: string | null;
  warnings: string[];
};
type PdfChunk = { str: string; transform: number[]; width?: number; height?: number };
export type StatementTextChunk = { text: string; x: number; y: number; width: number };
type Chunk = StatementTextChunk;
type Line = { y: number; items: Chunk[]; text: string };
type Header = { top:number; bottom:number; dateX:number; valueDateX?:number; narrationX?:number; refX?:number; debitX?:number; creditX?:number; balanceX?:number };
type ParsedPage = { rows:ExtractedTransaction[]; warning:string; header:Header|null };
type ExtractionOptions = {ocrPage?:OcrPageProcessor};

const DATE_RE=/\b((?:0?[1-9]|[12]\d|3[01])\s*[\/-]\s*(?:0?[1-9]|1[0-2]|[A-Za-z]{3})\s*[\/-]\s*\d{2,4})\b/;
const MONEY_RE=/-?\d[\d,]*\.\d{2}/g;
export const DEBIT_HEADER_RE=/^(?:debits?|withdraw(?:al)?s?(?:amt)?)$/i;
const clean=(v:string)=>v.replace(/\s+/g," ").trim();
function parseMoney(value:string){
  const normalized=value.replace(/(\d[\d,]*\.)\s+(\d{2})/g,"$1$2").replace(/\s+/g,"");
  const match=normalized.match(/-?\d[\d,]*\.\d{1,2}/)||normalized.match(/-?\d[\d,]*/); if(!match)return 0;
  const amount=Number(match[0].replace(/,/g,"")); return /D\s*R\.?/i.test(value)&&amount>0?-amount:amount;
}
function formatDate(raw:string,nearby:string){
  const normalized=raw.replace(/\s*([/-])\s*/g,"$1");
  const split=normalized.match(/^(\d{1,2}[/-][A-Za-z]{3}[/-])(\d{2})$/);
  if(split&&split[2]==="20"){const tail=nearby.match(/(?:^|\s)(2[0-9])(?:\s|$)/);if(tail)return `${split[1]}20${tail[1]}`;}
  return normalized;
}
function groupLines(chunks:Chunk[]){
  const groups:Line[]=[];
  for(const item of [...chunks].sort((a,b)=>b.y-a.y||a.x-b.x)){
    let line=groups.find(g=>Math.abs(g.y-item.y)<=2.2); if(!line){line={y:item.y,items:[],text:""};groups.push(line);} line.items.push(item);
  }
  return groups.sort((a,b)=>b.y-a.y).map(line=>{line.items.sort((a,b)=>a.x-b.x);line.text=clean(line.items.map(i=>i.text).join(" "));return line;});
}
export function identifyBank(text:string,fileName:string){
  const n=fileName.toLowerCase(),s=text.toLowerCase();
  if(/\bcanara\b|\bcnrb\b/.test(n))return "Canara Bank";
  if(/\bicici\b/.test(n))return "ICICI Bank";if(/\bkvb\b/.test(n))return "Karur Vysya Bank";if(/\bhdfc\b/.test(n))return "HDFC Bank";
  if(/-\s*bom\b/i.test(n))return "Bank of Maharashtra";if(/-\s*bob\b/i.test(n))return "Bank of Baroda";if(/\byesb\b/i.test(n))return "YES Bank";if(/\bpnb\b/i.test(n))return "Punjab National Bank";
  if(s.includes("canara bank")||s.includes("cnrb0"))return "Canara Bank";
  if(s.includes("icici bank"))return "ICICI Bank";if(s.includes("karur vysya")||s.includes("kvbl"))return "Karur Vysya Bank";
  if(s.includes("hdfc bank")||s.includes("hdfc0"))return "HDFC Bank";if(s.includes("bank of maharashtra")||s.includes("mahb0"))return "Bank of Maharashtra";
  if(s.includes("bank of baroda")||s.includes("bob world"))return "Bank of Baroda";if(s.includes("yes bank")||s.includes("yesb0"))return "YES Bank";if(s.includes("punjab national bank"))return "Punjab National Bank";
  if(s.includes("state bank of india")||s.includes("sbin0"))return "State Bank of India";
  return "Bank pending confirmation";
}
function findHeader(lines:Line[]):Header|null{
  for(const balanceLine of lines.filter(l=>/balance/i.test(l.text))){
    const block=lines.filter(l=>Math.abs(l.y-balanceLine.y)<=20), blockText=block.map(l=>l.text).join(" ");
    const blockItems=block.flatMap(l=>l.items).map(i=>i.text.trim());
    const labelScore=[/^.*date:?$/i,/^(debit|withdra)/i,/^(credit|deposit)/i,/balance$/i].filter(re=>blockItems.some(text=>re.test(text))).length;
    if(labelScore<4)continue;
    if(!/(debit|withdra)/i.test(blockText)||!/(credit|deposit)/i.test(blockText)||!/(date)/i.test(blockText))continue;
    const items=block.flatMap(l=>l.items),find=(re:RegExp)=>items.filter(i=>re.test(i.text.replace(/[^A-Za-z]/g,""))).sort((a,b)=>a.x-b.x)[0]?.x;
    const dateXs=items.filter(i=>/date/i.test(i.text)).map(i=>i.x).sort((a,b)=>a-b); if(dateXs[0]===undefined)continue;
    const headerLines=block.filter(l=>!DATE_RE.test(l.text)&&/(date|narration|description|particular|remarks|cheq|chq|reference|ref|debit|withdra|credit|deposit|balance|channel)/i.test(l.text));
    return {top:Math.max(...headerLines.map(l=>l.y)),bottom:Math.min(...headerLines.map(l=>l.y)),dateX:dateXs[0],valueDateX:dateXs[1],narrationX:find(/^(narration|description|particulars?|remarks)$/i),refX:find(/^(?:(?:alpha)?chqno|chequeno|cheqno|chqrefno|noreferenceno|reference(?:no)?|refno)$/i),debitX:find(DEBIT_HEADER_RE),creditX:find(/^(credits?|deposits?(?:amt)?)$/i),balanceX:find(/^(?:(?:closing|running)?)balance$/i)};
  }
  return null;
}
function boundsFor(header:Header,pageWidth:number){
  const debit=header.debitX,credit=header.creditX,balance=header.balanceX;
  if(debit===undefined||credit===undefined||balance===undefined||!(debit<credit&&credit<balance))return null;
  const columnsAfterBalance=[header.refX,header.narrationX].filter((x):x is number=>x!==undefined&&x>balance+8);
  const balanceEnd=columnsAfterBalance.length?Math.min(...columnsAfterBalance)-3:pageWidth+10;
  return {debit:[Math.max(0,debit-25),Math.max(0,debit-3),credit-3] as [number,number,number],credit:[Math.max(0,credit-25),credit-3,balance-3] as [number,number,number],balance:[Math.max(0,balance-25),balance-3,balanceEnd] as [number,number,number]};
}
function columnText(items:Chunk[],range:[number,number,number]){return items.filter(i=>{const right=i.x+i.width;return i.x>=range[0]&&right>=range[1]&&right<range[2]+.5;}).sort((a,b)=>b.y-a.y||a.x-b.x).map(i=>i.text).join(" ");}
function hasMoney(text:string){return /-?\s*\d[\d,]*\.\s*\d{1,2}(?:\s*(?:Cr|Dr)\.?)?/i.test(text);}
function monetaryValues(text:string){return [...text.replace(/(\d[\d,]*\.)\s+(\d{2})/g,"$1$2").matchAll(MONEY_RE)].map(m=>Number(m[0].replace(/,/g,""))).filter(Number.isFinite);}
function rowAmounts(items:Chunk[],header:Header,source:string,ranges:ReturnType<typeof boundsFor>){
  if(ranges){
    const debitText=columnText(items,ranges.debit),creditText=columnText(items,ranges.credit),balanceText=columnText(items,ranges.balance);
    const hasDebit=hasMoney(debitText),hasCredit=hasMoney(creditText),hasBalance=hasMoney(balanceText);
    if(hasBalance&&(hasDebit||hasCredit))return {debit:hasDebit?Math.abs(parseMoney(debitText)):0,credit:hasCredit?Math.abs(parseMoney(creditText)):0,balance:parseMoney(balanceText),used:true};
  }
  const amountStart=(header.debitX??header.creditX??header.balanceX??header.dateX)-30;
  const candidates=items.filter(i=>/^-?(?:\d[\d,]*\.?\d{0,2}|\.\d{2})(?:\s*(?:Cr|Dr))?$/i.test(i.text.trim())&&i.x>amountStart);
  const clusters:{x:number,items:Chunk[]}[]=[];
  for(const item of [...candidates].sort((a,b)=>a.x-b.x)){
    let cluster=clusters.find(c=>Math.abs(c.x-item.x)<28);if(!cluster){cluster={x:item.x,items:[]};clusters.push(cluster);}cluster.items.push(item);cluster.x=Math.min(cluster.x,item.x);
  }
  const values=clusters.map(c=>({x:c.x,value:parseMoney(c.items.sort((a,b)=>b.y-a.y||a.x-b.x).map(i=>i.text).join(" "))})).filter(v=>Number.isFinite(v.value)).sort((a,b)=>a.x-b.x);
  if(values.length<2)return {debit:0,credit:0,balance:0,used:false};
  const balance=values.at(-1)?.value||0,transactions=values.slice(0,-1);let debit=0,credit=0;
  if(transactions.length>=2){debit=Math.abs(transactions[0].value);credit=Math.abs(transactions[1].value);}
  else if(transactions.length===1){
    const amount=Math.abs(transactions[0].value),creditCue=/\b(cr|credit|deposit|by transfer|rtgs cr|neft cr|cash dep|refund|reversal)\b/i.test(source),debitCue=/\b(dr|debit|withdraw|to transfer|charge|gst|trf to|loan recovery|purchase)\b/i.test(source);
    if(header.creditX!==undefined&&transactions[0].x<header.creditX-3)debit=amount;
    else if(header.creditX!==undefined&&header.balanceX!==undefined&&transactions[0].x<header.balanceX-3)credit=amount;
    else if(creditCue&&!debitCue)credit=amount;else if(debitCue&&!creditCue)debit=amount;else debit=amount;
  }
  return {debit,credit,balance,used:true};
}
function extractRef(text:string){const values=text.match(/\b[A-Z0-9][A-Z0-9/-]{7,}\b/gi)||[];return values.find(v=>/\d/.test(v)&&!DATE_RE.test(v))?.slice(0,40)||"";}
function isBoilerplate(text:string){return /page \d+ of|statement of a\/c|transaction.*date|withdrawal|running balance|customer care|computer generated|opening balance|closing balance|account summary|total credit amount|\bB\/F\b|\bC\/F\b/i.test(text);}
function isStructuralRow(text:string){return /statement of transactions in .* account|loan (?:detail|summary)|total relationship|asset liab|abbreviations|sanctioned amount|account summary|total credit amount/i.test(text);}
function isAccountMetadataBlock(text:string){return (text.match(/\b(?:customer\s*id|acc\.?\s*no\.?|account\s*(?:no|number)|acc\.?\s*type|st\.?\s*date|st\.?\s*period|mobile\s*no\.?|email\s*id)\b/gi)||[]).length>=2;}
function isGenuineOpeningBalanceRow(text:string,debit:number,credit:number,balance:number){
  return !!balance&&!debit&&!credit&&/\b(?:b\/?f|brought\s+forward|opening\s+balance)\b/i.test(text);
}

export function reconcileRunningBalances(rows:ExtractedTransaction[]){
  for(let i=1;i<rows.length;i++){
    const previous=rows[i-1],current=rows[i];if(current.accountBoundary)continue;
    const expected=previous.balance+current.credit-current.debit,swapped=previous.balance+current.debit-current.credit;
    if(previous.balance&&current.balance&&Math.abs(expected-current.balance)>.11&&Math.abs(swapped-current.balance)<=.11){
      const debit=current.debit;current.debit=current.credit;current.credit=debit;
      current.issue=(current.issue||"").replace(/;?\s*Running balance mismatch/g,"");
      if(!current.issue){current.validation="Valid";current.confidence=Math.max(current.confidence,96);}
    }else if(previous.balance&&current.balance&&Math.abs(expected-current.balance)>.11){
      current.confidence=Math.min(current.confidence,82);current.validation="Review";
      if(!/Running balance mismatch/i.test(current.issue||""))current.issue=clean(`${current.issue||""}; Running balance mismatch`).replace(/^; /,"");
    }
  }
  return rows;
}

export function parseStatementPage(chunks:StatementTextChunk[],pageNo:number,pageWidth:number,fileKey:string,previousHeader:Header|null=null):ParsedPage{
  const lines=groupLines(chunks),detectedHeader=findHeader(lines),header=detectedHeader||previousHeader;if(!header)return {rows:[] as ExtractedTransaction[],warning:`Page ${pageNo}: transaction header was not mapped`,header:null};
  // Bank of Baroda can place the end of one logical statement page above the
  // repeated header for the next logical page on the same physical PDF page.
  // Parse that upper continuation before cropping to the newly detected table.
  let continuationRows:ExtractedTransaction[]=[];
  if(detectedHeader&&previousHeader&&lines.some(line=>line.y>detectedHeader.top+1&&/\bpage total\b/i.test(line.text))){
    const upperChunks=lines.filter(line=>line.y>detectedHeader.top+1).flatMap(line=>line.items);
    const continuation=parseStatementPage(upperChunks,pageNo,pageWidth,`${fileKey}-continuation`,previousHeader);
    continuationRows=continuation.rows;
  }
  const tableLines=detectedHeader?lines.filter(l=>l.y<header.bottom-1):lines;
  const dateTolerance=header.dateX>120?25:45;
  const anchorCandidates=tableLines.filter(line=>{
    const dateMatch=line.text.match(DATE_RE);if(!dateMatch)return false;
    if(header.dateX<120&&(dateMatch.index||0)>5)return false;
    const dateItem=line.items.find(item=>(DATE_RE.test(item.text)||/^\d{1,2}$/.test(item.text.trim()))&&Math.abs(item.x-header.dateX)<dateTolerance);
    return !!dateItem;
  });
  const anchors=anchorCandidates.filter((line,index)=>index===0||Math.abs(anchorCandidates[index-1].y-line.y)>7);
  if(!anchors.length){
    const pageText=lines.map(line=>line.text).join(" ");
    const isStatementSummary=/grand total|end of statement/i.test(pageText);
    return {rows:continuationRows,warning:isStatementSummary||continuationRows.length?"":`Page ${pageNo}: no dated transaction rows found`,header};
  }
  const ranges=boundsFor(header,pageWidth),rows:ExtractedTransaction[]=[];
  for(let index=0;index<anchors.length;index++){
    const anchor=anchors[index],prev=anchors[index-1],next=anchors[index+1];
    const splitDateAtStart=/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(anchor.items.slice(0,5).map(item=>item.text.trim()).join(""));
    const denseSplitLayout=(header.dateX>120&&(header.debitX||999)<420)||splitDateAtStart;
    const firstRowTop=anchor.y+16;
    const separatedFromPrevious=!!prev&&prev.y-anchor.y>70,separatedFromNext=!!next&&anchor.y-next.y>70;
    const upper=denseSplitLayout?(prev&&!separatedFromPrevious?anchor.y+4:firstRowTop):(prev&&!separatedFromPrevious?(prev.y+anchor.y)/2:firstRowTop);
    const lower=denseSplitLayout?(next&&!separatedFromNext?next.y+4:Math.max(0,anchor.y-50)):(next&&!separatedFromNext?(anchor.y+next.y)/2:Math.max(0,anchor.y-42));
    const regionLines=tableLines.filter(l=>l.y<=upper&&l.y>lower),accountBoundary=regionLines.some(l=>/account\s*number|opening balance|closing balance/i.test(l.text));
    const dataLines=regionLines.filter(l=>!/^\s*(?:closing balance|page total|grand total)\b/i.test(l.text));
    const items=dataLines.flatMap(l=>l.items),source=clean(dataLines.map(l=>l.text).join(" "));
    const rawDates=source.match(new RegExp(DATE_RE.source,"g"))||[],date=formatDate(rawDates[0]||anchor.text.match(DATE_RE)?.[1]||"",source),valueDate=formatDate(rawDates[1]||date,source);
    let debit=0,credit=0,balance=0,usedGeometry=false;
    const structured=rowAmounts(items,header,source,ranges);debit=structured.debit;credit=structured.credit;balance=structured.balance;usedGeometry=structured.used;
    if(!usedGeometry&&ranges){debit=Math.abs(parseMoney(columnText(items,ranges.debit)));credit=Math.abs(parseMoney(columnText(items,ranges.credit)));balance=parseMoney(columnText(items,ranges.balance));usedGeometry=!!balance;}
    if(!balance){const amounts=monetaryValues(source);if(amounts.length){balance=amounts.at(-1)||0;const amount=amounts.length>1?amounts.at(-2)||0:0;const creditCue=/\b(cr|credit|deposit|by transfer|rtgs cr|neft cr|cash deposit)\b/i.test(source);if(creditCue)credit=Math.abs(amount);else debit=Math.abs(amount);}}
    if(isGenuineOpeningBalanceRow(source,debit,credit,balance))continue;
    const narrationAfterBalance=header.narrationX!==undefined&&header.balanceX!==undefined&&header.narrationX>header.balanceX;
    const narrationItems=items.filter(i=>{const x=i.x+i.width/2,min=narrationAfterBalance?(header.narrationX||0)-20:(header.narrationX!==undefined?Math.max(header.dateX,header.narrationX-30):header.dateX+35),max=narrationAfterBalance?pageWidth+10:(header.debitX!==undefined?header.debitX-5:pageWidth*.62);return x>=min&&x<max&&!DATE_RE.test(i.text)&&!/^\d{1,4}$/.test(i.text)&&!/^[-–]$/.test(i.text);});
    let narration=clean(narrationItems.sort((a,b)=>b.y-a.y||a.x-b.x).map(i=>i.text).join(" "));if(!narration)narration=clean(source.replace(new RegExp(DATE_RE.source,"g"),"").replace(MONEY_RE,"").replace(/\s+/g," "));
    if(isStructuralRow(narration)||isAccountMetadataBlock(source)||(isBoilerplate(narration)&&!debit&&!credit))continue;
    if(!debit&&!credit&&!balance)continue;
    const refX=header.refX;
    const refUpper=refX!==undefined&&header.balanceX!==undefined&&refX>header.balanceX?(header.narrationX&&header.narrationX>refX?header.narrationX-3:pageWidth+10):(header.debitX||pageWidth*.7);
    const ref=refX!==undefined?extractRef(clean(items.filter(i=>i.x+i.width/2>=refX-25&&i.x+i.width/2<refUpper).map(i=>i.text).join(" "))):extractRef(narration);
    let confidence=55+(usedGeometry?22:5)+(narration.length>4?8:0)+(date?7:0)+(balance!==0?6:0);const issues:string[]=[];if(!usedGeometry)issues.push("Column geometry fallback used");if(!narration)issues.push("Narration not detected");if(!debit&&!credit)issues.push("Transaction amount not isolated");if(debit&&credit)issues.push("Both debit and credit contain values");confidence=Math.min(99,confidence);
    rows.push({id:`${fileKey}-${pageNo}-${index}`,page:pageNo,date,valueDate,narration,ref,debit,credit,balance,confidence,validation:issues.length||confidence<85?"Review":"Valid",issue:issues.join("; "),source,accountBoundary});
  }
  const combinedRows=[...continuationRows,...rows];
  reconcileRunningBalances(combinedRows);
  return {rows:combinedRows,warning:"",header};
}

function scaledHeader(header:Header|null,fromWidth:number,toWidth:number){
  if(!header||!fromWidth||Math.abs(fromWidth-toWidth)<1)return header;
  const ratio=toWidth/fromWidth,scale=(value:number|undefined)=>value===undefined?undefined:value*ratio;
  return {
    top:header.top*ratio,bottom:header.bottom*ratio,dateX:header.dateX*ratio,
    valueDateX:scale(header.valueDateX),narrationX:scale(header.narrationX),refX:scale(header.refX),
    debitX:scale(header.debitX),creditX:scale(header.creditX),balanceX:scale(header.balanceX),
  };
}

export async function extractBankStatement(fileName:string,data:Uint8Array,password?:string,options:ExtractionOptions={}):Promise<ExtractionResult>{
  const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
  if(typeof window!=="undefined"){
    const workerModule=await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc=workerModule.default;
  }
  const pdf=await pdfjs.getDocument({data,password}).promise;
  let bank="Bank pending confirmation",nativePages=0,scannedPages=0,ocrPages=0,ocrEngine:string|null=null,previousHeader:Header|null=null,previousHeaderWidth=0;const rows:ExtractedTransaction[]=[],warnings:string[]=[];
  try{
    for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
      const page=await pdf.getPage(pageNo),viewport=page.getViewport({scale:1}),content=await page.getTextContent();
      let chunks=(content.items as PdfChunk[]).filter(i=>i.str?.trim()).map(i=>({text:clean(i.str),x:i.transform[4],y:i.transform[5],width:i.width||0}));
      let pageWidth=viewport.width,ocrConfidence=0;
      if(chunks.length<8){
        scannedPages++;
        if(!options.ocrPage){warnings.push(`Page ${pageNo}: scan-only page requires OCR`);continue;}
        try{
          const ocr=await options.ocrPage(page,pageNo);
          chunks=ocr.chunks.map(item=>({text:clean(item.text),x:item.x,y:item.y,width:item.width}));
          pageWidth=ocr.width;ocrConfidence=ocr.confidence;ocrPages++;ocrEngine=ocr.engine;
          warnings.push(`Page ${pageNo}: OCR processed by ${ocr.engine} at ${Math.round(ocr.confidence)}% text confidence`);
          warnings.push(...ocr.warnings.map(value=>`Page ${pageNo}: ${value}`));
          if(chunks.length<8){warnings.push(`Page ${pageNo}: OCR did not recover enough text for transaction mapping`);continue;}
        }catch(error){
          warnings.push(`Page ${pageNo}: OCR failed — ${error instanceof Error?error.message:String(error)}`);
          continue;
        }
      }else nativePages++;
      if(pageNo===1||bank==="Bank pending confirmation")bank=identifyBank(chunks.map(i=>i.text).join(" "),fileName);
      const prior=scaledHeader(previousHeader,previousHeaderWidth,pageWidth);
      const parsed=parseStatementPage(chunks,pageNo,pageWidth,fileName.replace(/\W+/g,"-").slice(0,36),prior);
      if(parsed.header){previousHeader=parsed.header;previousHeaderWidth=pageWidth;}
      if(ocrConfidence)for(const row of parsed.rows){
        row.confidence=Math.min(row.confidence,Math.max(55,Math.round(ocrConfidence)));
        if(row.confidence<85){
          row.validation="Review";
          row.issue=clean(`${row.issue||""}; OCR text should be verified`).replace(/^; /,"");
        }
      }
      rows.push(...parsed.rows);if(parsed.warning)warnings.push(parsed.warning);
    }
    reconcileRunningBalances(rows);
    if(!rows.length&&(nativePages||ocrPages))warnings.unshift("No transaction rows passed structural validation");return {rows,pages:pdf.numPages,bank,nativePages,scannedPages,ocrPages,ocrEngine,warnings};
  }finally{
    await pdf.destroy();
  }
}
