import {
  normalizeOcrPageCoordinates,
  type OcrPageProcessor,
} from "./ocr-types.ts";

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
export type StatementTextChunk = { text: string; x: number; y: number; width: number; confidence?: number };
type Chunk = StatementTextChunk;
type Line = { y: number; items: Chunk[]; text: string };
type Header = {
  top:number; bottom:number; dateX:number; valueDateX?:number; narrationX?:number; refX?:number;
  debitX?:number; creditX?:number; debitEnd?:number; creditEnd?:number;
  directionX?:number; amountX?:number; balanceX?:number;
};
type ParsedPage = { rows:ExtractedTransaction[]; warning:string; header:Header|null; leadingContinuation:string };
type ExtractionOptions = {ocrPage?:OcrPageProcessor};

const DATE_RE=/\b((?:0?[1-9]|[12]\d|3[01])\s*[./-]\s*(?:0?[1-9]|1[0-2]|[A-Za-z]{3})\s*[./-]\s*\d{2,4})\b/;
const OCR_DATE_RE=/\b([0-9OQ@IlSBGZ]{1,2}\s*[./-]\s*[0-9OQ@IlSBGZ]{1,2}\s*[./-]\s*[0-9OQ@IlSBGZ]{2,4})\b/i;
const MONEY_RE=/-?\d[\d,]*\.\d{2}/g;
const SIGNED_BALANCE_RE=/\d[\d,]*\.\s*\d{1,3}\s*(?:Cr|Dr|Cn|Dn|[O0]r)\b/i;
export const DEBIT_HEADER_RE=/^(?:debits?|withdraw(?:al)?s?(?:amt)?)$/i;
export const BALANCE_HEADER_RE=/^(?:(?:available|closing|running|ledger|current)?)balance(?:amount|amt)?(?:inr)?$/i;
const clean=(v:string)=>v.replace(/\s+/g," ").trim();
function normalizeOcrDigits(value:string){
  return value.replace(/[OQ@]/gi,"0").replace(/[Il]/g,"1").replace(/S/gi,"5").replace(/B/gi,"8").replace(/G/gi,"6").replace(/Z/gi,"2");
}
function normalizeDateCandidate(value:string){
  const exact=clean(value).match(new RegExp(`^${DATE_RE.source}$`));if(exact)return exact[1].replace(/\s*([./-])\s*/g,"$1");
  const candidate=clean(value).match(new RegExp(`^${OCR_DATE_RE.source}$`));if(!candidate)return "";
  const separator=candidate[1].match(/[./-]/)?.[0]||"-";
  const parts=candidate[1].split(/[./-]/).map(part=>normalizeOcrDigits(part.trim()));
  if(parts.some(part=>!/^\d+$/.test(part)))return "";
  let day=Number(parts[0]),month=Number(parts[1]);
  if(day>31){
    if(parts[0].length===2&&parts[0][0]==="3")day=30;
    else if(parts[0].length===2)day=Number(parts[0][1]);
  }
  if(month>12&&parts[1].length===2)month=Number(parts[1][1]);
  const year=Number(parts[2]);
  if(day<1||day>31||month<1||month>12||year<0)return "";
  return `${String(day).padStart(2,"0")}${separator}${String(month).padStart(2,"0")}${separator}${parts[2]}`;
}
const isDateOnly=(value:string)=>!!normalizeDateCandidate(value);
function parseMoney(value:string){
  const normalized=value.replace(/\bCn\b/gi,"Cr").replace(/\bDn\b/gi,"Dr").replace(/(\.\d)[eE](?=\s*(?:Cr|Dr))/gi,(_match,prefix)=>`${prefix}0`).replace(/(\d[\d,]*\.)\s+(\d{2})/g,"$1$2").replace(/\s+/g,"");
  const match=normalized.match(/-?\d[\d,]*\.\d{1,2}/)||normalized.match(/-?\d[\d,]*/); if(!match)return 0;
  const amount=Number(match[0].replace(/,/g,"")); return /D\s*R\.?/i.test(value)&&amount>0?-amount:amount;
}
function formatDate(raw:string,nearby:string){
  const normalized=raw.replace(/\s*([./-])\s*/g,"$1");
  const split=normalized.match(/^(\d{1,2}[./-][A-Za-z]{3}[./-])(\d{2})$/);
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
function completeTrailingDateFragments(chunks:Chunk[]){
  const years=chunks.flatMap(item=>{
    const date=normalizeDateCandidate(item.text);if(!date)return [];
    const year=date.split(/[./-]/).at(-1);return year&&/^\d{2,4}$/.test(year)?[{year,y:item.y}]:[];
  });
  if(!years.length)return chunks;
  return chunks.map(item=>{
    const match=clean(item.text).match(/^(\d{1,2})\s*([./-])\s*(\d{1,2})\s*\2\s*$/);
    if(!match)return item;
    const day=Number(match[1]),month=Number(match[3]);if(day<1||day>31||month<1||month>12)return item;
    const nearest=[...years].sort((a,b)=>Math.abs(a.y-item.y)-Math.abs(b.y-item.y))[0];
    return {...item,text:`${match[1]}${match[2]}${match[3]}${match[2]}${nearest.year}`};
  });
}
function median(values:number[]){
  const ordered=[...values].sort((a,b)=>a-b);
  if(!ordered.length)return 0;
  const middle=Math.floor(ordered.length/2);
  return ordered.length%2?ordered[middle]:(ordered[middle-1]+ordered[middle])/2;
}
function positionClusters(values:{position:number;money:boolean;dash:boolean}[],tolerance=18){
  const clusters:{position:number;values:typeof values;money:number;dash:number}[]=[];
  for(const value of [...values].sort((a,b)=>a.position-b.position)){
    let cluster=clusters.find(candidate=>Math.abs(candidate.position-value.position)<=tolerance);
    if(!cluster){cluster={position:value.position,values:[],money:0,dash:0};clusters.push(cluster);}
    cluster.values.push(value);
    cluster.position=median(cluster.values.map(item=>item.position));
    if(value.money)cluster.money++;
    if(value.dash)cluster.dash++;
  }
  return clusters.sort((a,b)=>a.position-b.position);
}
export function identifyBank(text:string,fileName:string){
  const n=fileName.toLowerCase(),s=text.toLowerCase();
  if(/\bujjivan\b/.test(n)||/ujjivan\s+small\s+finance\s+bank|\bujvn0\d+/i.test(s))return "Ujjivan Small Finance Bank";
  if(/lakshmi\w*\s+(?:co-?op|coop)\s+bank/.test(n)||/lakshmi\w*\s+(?:co-?op|coop)\s+(?:bank|sank)/.test(s))return "Sri Lakshminarayana Co-operative Bank";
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
    const items=block.flatMap(l=>l.items),normalized=items.map(item=>({item,label:item.text.replace(/[^A-Za-z]/g,"")}));
    const find=(re:RegExp)=>normalized.filter(({label})=>re.test(label)).sort((a,b)=>a.item.x-b.item.x)[0]?.item.x;
    const debitX=find(DEBIT_HEADER_RE),creditX=find(/^(credits?|deposits?(?:amt)?)$/i);
    const directionX=find(/^(?:crdr|drcr|transactiontype|type)$/i);
    const balanceX=find(BALANCE_HEADER_RE);
    const amountCandidates=normalized
      .filter(({label,item})=>/^amount(?:inr)?$/i.test(label)&&item.x>(directionX??-Infinity)+5&&item.x<(balanceX??Infinity))
      .sort((a,b)=>a.item.x-b.item.x);
    const amountX=amountCandidates[0]?.item.x;
    const splitAmountLayout=debitX!==undefined&&creditX!==undefined&&balanceX!==undefined;
    const directionAmountLayout=directionX!==undefined&&amountX!==undefined&&balanceX!==undefined&&directionX<amountX&&amountX<balanceX;
    if(!/date/i.test(blockText)||(!splitAmountLayout&&!directionAmountLayout))continue;
    const dateXs=items.filter(i=>/date/i.test(i.text)).map(i=>i.x).sort((a,b)=>a-b); if(dateXs[0]===undefined)continue;
    const headerLines=block.filter(l=>!DATE_RE.test(l.text)&&/(date|narration|description|particular|remarks|cheq|chq|reference|ref|debit|withdra|credit|deposit|balance|channel|amount|cr\s*\/\s*dr|dr\s*\/\s*cr)/i.test(l.text));
    return {
      top:Math.max(...headerLines.map(l=>l.y)),bottom:Math.min(...headerLines.map(l=>l.y)),
      dateX:dateXs[0],valueDateX:dateXs[1],
      narrationX:find(/^(narration|description|particulars?|remarks)$/i),
      refX:find(/^(?:(?:alpha)?chqno|chequeno|cheqno|chqrefno|noreferenceno|reference(?:no)?|refno)$/i),
      debitX,creditX,directionX,amountX,balanceX,
    };
  }
  return null;
}
function inferHeaderFromTransactionRows(lines:Line[],pageWidth:number):Header|null{
  const datedLines=lines.filter(line=>line.items.filter(item=>!!normalizeDateCandidate(item.text)).length>=2);
  if(datedLines.length<2)return null;
  const minimumHits=Math.max(2,Math.ceil(datedLines.length*.45));
  const dateClusters=positionClusters(datedLines.flatMap(line=>line.items
    .filter(item=>!!normalizeDateCandidate(item.text))
    .map(item=>({position:item.x,money:false,dash:false}))),12)
    .filter(cluster=>cluster.values.length>=minimumHits);
  if(dateClusters.length<2)return null;
  const [dateColumn,valueDateColumn]=dateClusters;
  if(valueDateColumn.position-dateColumn.position<20||valueDateColumn.position>pageWidth*.45)return null;
  const amountToken=/^(?:[-–—]|[₹$€£]?\s*-?\d[\d,]*\.\d{1,2}(?:\s*(?:Cr|Dr))?)$/i;
  const amountClusters=positionClusters(datedLines.flatMap(line=>line.items
    .filter(item=>amountToken.test(item.text.trim()))
    .filter(item=>item.x+item.width/2>valueDateColumn.position+25)
    .map(item=>{
      const value=item.text.trim();
      return {position:item.x+item.width/2,money:hasMoney(value),dash:/^[-–—]$/.test(value)};
    })),20).filter(cluster=>cluster.values.length>=minimumHits);
  const balanceCluster=[...amountClusters].reverse().find(cluster=>cluster.money>=minimumHits);
  if(!balanceCluster)return null;
  const transactionClusters=amountClusters.filter(cluster=>cluster.position<balanceCluster.position-25);
  if(transactionClusters.length<2)return null;
  const [debitCluster,creditCluster]=transactionClusters.slice(-2);
  if(!(dateColumn.position<valueDateColumn.position&&valueDateColumn.position<debitCluster.position
    &&debitCluster.position<creditCluster.position&&creditCluster.position<balanceCluster.position))return null;
  const referenceCluster=transactionClusters.at(-3);
  const highestDateY=Math.max(...datedLines.map(line=>line.y));
  const rowTextItems=datedLines.flatMap(anchor=>lines
    .filter(line=>line.y<=anchor.y+12&&line.y>=anchor.y-55)
    .flatMap(line=>line.items))
    .filter(item=>{
      const center=item.x+item.width/2;
      return center>valueDateColumn.position+25&&center<debitCluster.position-20
        &&!normalizeDateCandidate(item.text)&&!amountToken.test(item.text.trim())
        &&/[A-Za-z]/.test(item.text);
    });
  const narrationX=rowTextItems.length?median(rowTextItems.map(item=>item.x)):valueDateColumn.position+45;
  const visibleBalanceLine=lines
    .filter(line=>/balance/i.test(line.text)&&line.y>highestDateY)
    .sort((a,b)=>a.y-b.y)[0];
  const inferredBottom=highestDateY+16;
  return {
    top:visibleBalanceLine?.y??inferredBottom,
    bottom:inferredBottom,
    dateX:dateColumn.position,
    valueDateX:valueDateColumn.position,
    narrationX,
    refX:referenceCluster?.position,
    debitX:debitCluster.position,
    creditX:creditCluster.position,
    balanceX:balanceCluster.position,
  };
}
function boundsFor(header:Header,pageWidth:number){
  const debit=header.debitX,credit=header.creditX,balance=header.balanceX;
  if(debit===undefined||credit===undefined||balance===undefined||!(debit<credit&&credit<balance))return null;
  const columnsAfterBalance=[header.refX,header.narrationX].filter((x):x is number=>x!==undefined&&x>balance+8);
  const balanceEnd=columnsAfterBalance.length?Math.min(...columnsAfterBalance)-3:pageWidth+10;
  return {debit:[Math.max(0,debit-45),Math.max(0,debit-3),credit-3] as [number,number,number],credit:[Math.max(0,credit-45),credit-3,balance-3] as [number,number,number],balance:[Math.max(0,balance-45),balance-3,balanceEnd] as [number,number,number]};
}
function columnText(items:Chunk[],range:[number,number,number]){return items.filter(i=>{const right=i.x+i.width;return i.x>=range[0]&&right>=range[1]&&right<range[2]+.5;}).sort((a,b)=>b.y-a.y||a.x-b.x).map(i=>i.text).join(" ");}
function hasMoney(text:string){return /-?\s*\d[\d,]*\.\s*\d{1,2}(?:\s*(?:Cr|Dr)\.?)?/i.test(text);}
function rowOcrConfidence(items:Chunk[]){
  const scores=items.map(item=>item.confidence).filter((value):value is number=>Number.isFinite(value));
  return scores.length?Math.round(median(scores)):null;
}
function monetaryValues(text:string){return [...text.replace(/(\d[\d,]*\.)\s+(\d{2})/g,"$1$2").matchAll(MONEY_RE)].map(m=>Number(m[0].replace(/,/g,""))).filter(Number.isFinite);}
function spatialMoney(items:Chunk[],minX:number,maxX:number){
  const candidates=items.filter(item=>item.x>=minX&&item.x<maxX);
  const lineValue=groupLines(candidates)
    .flatMap(line=>{
      const segments:Chunk[][]=[];
      for(const item of line.items){
        const current=segments.at(-1),previous=current?.at(-1);
        if(!current||!previous||item.x-(previous.x+previous.width)>12)segments.push([item]);
        else current.push(item);
      }
      return segments.map(segment=>{
        const normalized=segment.map(item=>item.text.trim()).join("").replace(/[₹$€£]/g,"");
        const match=normalized.match(/-?\d[\d,]*\.\d{2}/);
        if(!match)return null;
        const value=parseMoney(normalized);
        return Number.isFinite(value)?{value,digits:match[0].replace(/\D/g,"").length}:null;
      });
    })
    .filter((value):value is {value:number;digits:number}=>value!==null)
    .sort((a,b)=>b.digits-a.digits)[0];
  if(lineValue)return lineValue.value;
  const primary=[...candidates]
    .filter(item=>/^\d[\d,]*\.\d{1,2}$/.test(item.text.trim()))
    .sort((a,b)=>b.text.replace(/\D/g,"").length-a.text.replace(/\D/g,"").length)[0];
  if(!primary)return null;
  let value=primary.text.trim();
  if(/\.\d$/.test(value)){
    const tail=candidates.find(item=>/^\d$/.test(item.text.trim())&&item.x>=primary.x+primary.width-10&&item.y<primary.y&&primary.y-item.y<=24);
    if(tail)value+=tail.text.trim();
  }
  const negative=candidates.some(item=>/^[-−]$/.test(item.text.trim())&&item.x>=primary.x+primary.width-8&&Math.abs(item.y-primary.y)<=24);
  const amount=Number(value.replace(/,/g,""));
  return Number.isFinite(amount)?(negative?-amount:amount):null;
}
function spatialMoneyByEnd(items:Chunk[],targetEnd:number){
  const values=groupLines(items).flatMap(line=>{
    const segments:Chunk[][]=[];
    for(const item of line.items){
      const current=segments.at(-1),previous=current?.at(-1);
      if(!current||!previous||item.x-(previous.x+previous.width)>12)segments.push([item]);
      else current.push(item);
    }
    return segments.map(segment=>{
      const text=segment.map(item=>item.text.trim()).join("");
      if(!/\d[\d,]*\.\d{0,2}\b/.test(text))return null;
      const end=Math.max(...segment.map(item=>item.x+item.width)),value=parseMoney(text);
      return Number.isFinite(value)?{distance:Math.abs(end-targetEnd),value}:null;
    });
  }).filter((value):value is {distance:number;value:number}=>value!==null&&value.distance<=45);
  return values.sort((a,b)=>a.distance-b.distance)[0]?.value??null;
}
function isLeadingBalanceLayout(header:Header){
  return header.balanceX!==undefined&&header.debitX!==undefined&&header.creditX!==undefined
    &&header.balanceX<header.debitX&&header.debitX<header.creditX;
}
function leadingBalanceValue(items:Chunk[],header:Header){
  if(!isLeadingBalanceLayout(header))return null;
  const balanceLines=groupLines(items)
    .filter(line=>line.items.some(item=>item.x>=Math.max(0,(header.balanceX||0)-35)&&item.x<(header.debitX||Infinity)-20))
    .map(line=>({line,distance:Math.abs(Math.min(...line.items.map(item=>item.x))-(header.balanceX||0))}))
    .filter(({line})=>hasMoney(line.text.replace(/\bCn\b/gi,"Cr").replace(/\bDn\b/gi,"Dr"))&&SIGNED_BALANCE_RE.test(line.text))
    .sort((a,b)=>a.distance-b.distance);
  return balanceLines.length?parseMoney(balanceLines[0].line.text):null;
}
function rowAmounts(items:Chunk[],header:Header,source:string,ranges:ReturnType<typeof boundsFor>){
  if(isLeadingBalanceLayout(header)){
    const split=((header.debitX||0)+(header.creditX||0))/2;
    const debit=header.debitEnd!==undefined?spatialMoneyByEnd(items,header.debitEnd):spatialMoney(items,(header.debitX||0)-35,split-3);
    const credit=header.creditEnd!==undefined?spatialMoneyByEnd(items,header.creditEnd):spatialMoney(items,split-3,Infinity);
    const balance=leadingBalanceValue(items,header);
    if(debit!==null||credit!==null)return {debit:debit===null?0:Math.abs(debit),credit:credit===null?0:Math.abs(credit),balance:balance??0,used:true};
    if(balance!==null)return {debit:0,credit:0,balance,used:true};
  }
  if(header.directionX!==undefined&&header.amountX!==undefined&&header.balanceX!==undefined){
    const amount=spatialMoney(items,header.amountX-12,header.balanceX-3);
    const balance=spatialMoney(items,header.balanceX-12,Infinity);
    const direction=clean(items
      .filter(item=>item.x>=header.directionX-18&&item.x<header.amountX-4)
      .sort((a,b)=>b.y-a.y||a.x-b.x).map(item=>item.text).join(" "));
    if(amount!==null&&balance!==null&&/\b(?:CR|DR)\b/i.test(direction)){
      const credit=/\bCR\b/i.test(direction);
      return {debit:credit?0:Math.abs(amount),credit:credit?Math.abs(amount):0,balance,used:true};
    }
  }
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
function extractColumnRef(text:string){
  const long=extractRef(text);if(long)return long;
  return clean(text).match(/\b\d{2,12}\b/)?.[0]||"";
}
function isBoilerplate(text:string){return /page \d+ of|statement of a\/c|transaction.*date|withdrawal|running balance|customer care|computer generated|opening balance|closing balance|account summary|total credit amount|\bB\/F\b|\bC\/F\b/i.test(text);}
function isFooterLine(text:string){return /www\.icici\.bank\.in|dial your bank|registered mobile number|never share your (?:otp|cvv)|claims to be a bank employee/i.test(text);}
function isStructuralRow(text:string){return /statement of transactions in .* account|loan (?:detail|summary)|total relationship|asset liab|abbreviations|sanctioned amount|account summary|total credit amount/i.test(text);}
function isAccountMetadataBlock(text:string){return (text.match(/\b(?:customer\s*id|acc\.?\s*no\.?|account\s*(?:no|number)|acc\.?\s*type|st\.?\s*date|st\.?\s*period|mobile\s*no\.?|email\s*id)\b/gi)||[]).length>=2;}
function isGenuineOpeningBalanceRow(text:string,debit:number,credit:number,balance:number){
  return !!balance&&!debit&&!credit&&/\b(?:b\/?f|brought\s+forward|opening\s+balance)\b/i.test(text);
}

export function reconcileRunningBalances(rows:ExtractedTransaction[]){
  const delta=(row:ExtractedTransaction)=>row.credit-row.debit;
  const matches=(actual:number,expected:number)=>Math.abs(actual-expected)<=.11;
  const clearMismatch=(row:ExtractedTransaction)=>{
    row.issue=clean((row.issue||"").replace(/;?\s*Running balance mismatch/g,"")).replace(/^;\s*/,"");
    if(!row.issue){row.validation="Valid";row.confidence=Math.max(row.confidence,96);}
  };
  let logicalBalance=rows[0]?.balance||0;
  for(let i=1;i<rows.length;i++){
    const current=rows[i];if(current.accountBoundary){logicalBalance=current.balance||logicalBalance;continue;}
    const expected=logicalBalance+delta(current),swapped=logicalBalance+current.debit-current.credit;
    const next=rows[i+1];
    // ICICI can display two same-day transactions in serial-number order while
    // their running balances reflect the opposite posting order. Preserve the
    // source order, but validate against that local two-row posting sequence.
    if(logicalBalance&&current.balance&&next?.balance&&current.date===next.date&&!next.accountBoundary
      &&matches(next.balance,logicalBalance+delta(next))&&matches(current.balance,next.balance+delta(current))){
      clearMismatch(current);clearMismatch(next);logicalBalance=current.balance;i++;continue;
    }
    if(logicalBalance&&current.balance&&!matches(current.balance,expected)&&matches(current.balance,swapped)){
      const debit=current.debit;current.debit=current.credit;current.credit=debit;
      clearMismatch(current);
    }else if(logicalBalance&&current.balance&&!matches(current.balance,expected)){
      current.confidence=Math.min(current.confidence,82);current.validation="Review";
      if(!/Running balance mismatch/i.test(current.issue||""))current.issue=clean(`${current.issue||""}; Running balance mismatch`).replace(/^; /,"");
    }else clearMismatch(current);
    if(current.balance)logicalBalance=current.balance;
  }
  return rows;
}

function pageLeadingBalance(chunks:Chunk[],header:Header){
  if(!isLeadingBalanceLayout(header))return null;
  const lines=groupLines(chunks),dateTolerance=header.dateX>120?25:45;
  const firstDate=lines.find(line=>line.items.some(item=>!!normalizeDateCandidate(item.text)&&Math.abs(item.x-header.dateX)<dateTolerance));
  if(!firstDate)return null;
  const candidate=lines
    .filter(line=>line.y>firstDate.y+3&&SIGNED_BALANCE_RE.test(line.text))
    .filter(line=>line.items.some(item=>item.x>=Math.max(0,(header.balanceX||0)-35)&&item.x<(header.debitX||Infinity)-20))
    .sort((a,b)=>(a.y-firstDate.y)-(b.y-firstDate.y))[0];
  return candidate?parseMoney(candidate.text):null;
}
function parsedDate(value:string){
  const match=value.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);if(!match)return null;
  const year=Number(match[3].length===2?`20${match[3]}`:match[3]),month=Number(match[2]),day=Number(match[1]);
  const timestamp=Date.UTC(year,month-1,day);
  return Number.isFinite(timestamp)?{day,month,year,timestamp}:null;
}
function normalizeDominantDateYears(rows:ExtractedTransaction[]){
  const byMonth=new Map<number,Map<number,number>>();
  for(const row of rows){
    const date=parsedDate(row.date);if(!date)continue;
    const years=byMonth.get(date.month)||new Map<number,number>();
    years.set(date.year,(years.get(date.year)||0)+1);byMonth.set(date.month,years);
  }
  for(const row of rows){
    const date=parsedDate(row.date);if(!date)continue;
    const counts=[...(byMonth.get(date.month)||new Map<number,number>()).entries()].sort((a,b)=>b[1]-a[1]);
    const total=counts.reduce((sum,value)=>sum+value[1],0),dominant=counts[0];
    if(!dominant||dominant[1]<3||dominant[1]/Math.max(1,total)<.75||dominant[0]===date.year)continue;
    row.date=row.date.replace(/(\d{2}|\d{4})$/,value=>value.length===2?String(dominant[0]).slice(-2):String(dominant[0]));
    row.valueDate=row.date;
  }
}
function removeIssue(row:ExtractedTransaction,pattern:RegExp){
  row.issue=clean((row.issue||"").split(";").map(value=>value.trim()).filter(value=>value&&!pattern.test(value)).join("; "));
}
function addIssue(row:ExtractedTransaction,value:string){
  if(!(row.issue||"").toLowerCase().includes(value.toLowerCase()))row.issue=clean(`${row.issue||""}; ${value}`).replace(/^; /,"");
}
function setAmountFromDelta(row:ExtractedTransaction,delta:number){
  const amount=Math.round(Math.abs(delta)*100)/100;
  row.debit=delta<0?amount:0;row.credit=delta>0?amount:0;
  removeIssue(row,/Transaction amount not isolated|Both debit and credit contain values|Column geometry fallback used/i);
  addIssue(row,"Amount reconciled from consecutive running balances");
}
function reconcileLeadingBalanceRows(rows:ExtractedTransaction[],leadingRows:Set<ExtractedTransaction>,pageContinuations:Map<number,number>){
  if(rows.length<2||leadingRows.size<rows.length*.7)return rows;
  normalizeDominantDateYears(rows);
  const pages=new Map<number,{index:number;date:number;dates:number[];rows:ExtractedTransaction[]}>();
  rows.forEach((row,index)=>{
    const page=pages.get(row.page)||{index,date:Number.MAX_SAFE_INTEGER,dates:[],rows:[]};
    page.rows.push(row);
    const timestamp=parsedDate(row.date)?.timestamp;
    if(timestamp!==undefined)page.dates.push(timestamp);
    pages.set(row.page,page);
  });
  for(const page of pages.values()){
    page.dates.sort((a,b)=>a-b);
    page.date=page.dates[Math.floor(page.dates.length/2)]??Number.MAX_SAFE_INTEGER;
  }
  const physicalPages=[...pages.values()].sort((a,b)=>a.index-b.index);
  const duplicatePages=new Set<typeof physicalPages[number]>();
  const rowTokens=(row:ExtractedTransaction)=>new Set(`${row.ref||""} ${row.narration||""}`.toUpperCase()
    .replace(/[OQ]/g,"0").replace(/[IL]/g,"1")
    .match(/[A-Z0-9]{8,}/g)||[]);
  for(let index=0;index<physicalPages.length-1;index++){
    const first=physicalPages[index],second=physicalPages[index+1];
    const smaller=first.rows.length<=second.rows.length?first:second,larger=smaller===first?second:first;
    if(smaller.rows.length<5)continue;
    const largerTokens=larger.rows.map(rowTokens);
    const referenceMatches=smaller.rows.filter(row=>{
      const tokens=rowTokens(row);
      return largerTokens.some(other=>[...tokens].some(token=>other.has(token)));
    }).length;
    const balanceMatches=smaller.rows.filter(row=>row.balance&&larger.rows.some(other=>other.balance&&Math.abs(other.balance-row.balance)<=.11)).length;
    if(referenceMatches>=Math.max(4,Math.ceil(smaller.rows.length*.35))&&balanceMatches>=Math.ceil(smaller.rows.length*.25)){
      duplicatePages.add(smaller);
    }
  }
  const orderedPages=physicalPages.filter(page=>!duplicatePages.has(page));
  const incoming=(page:typeof orderedPages[number])=>{
    const first=page.rows.find(row=>!!row.balance);
    return first?first.balance-(first.credit-first.debit):null;
  };
  const outgoing=(page:typeof orderedPages[number])=>[...page.rows].reverse().find(row=>!!row.balance)?.balance??null;
  const transition=(left:typeof orderedPages[number]|undefined,right:typeof orderedPages[number]|undefined)=>{
    if(!left||!right)return 0;
    const from=outgoing(left),to=incoming(right);
    return from===null||to===null?0:Math.abs(from-to);
  };
  for(let index=0;index<orderedPages.length-1;index++){
    const current=orderedPages[index],next=orderedPages[index+1];
    const inversionDays=(current.date-next.date)/86_400_000;
    if(inversionDays<=0||inversionDays>21)continue;
    const previous=orderedPages[index-1],following=orderedPages[index+2];
    const physicalError=transition(previous,current)+transition(current,next)+transition(next,following);
    const swappedError=transition(previous,next)+transition(next,current)+transition(current,following);
    if(swappedError+.11<physicalError*.25)[orderedPages[index],orderedPages[index+1]]=[next,current];
  }
  rows.splice(0,rows.length,...orderedPages.flatMap(page=>page.rows));
  for(let index=1;index<rows.length;index++){
    if(rows[index].page===rows[index-1].page)continue;
    const continuation=pageContinuations.get(rows[index].page),previous=rows[index-1];
    if(continuation!==undefined&&!previous.balance){
      previous.balance=continuation;
      removeIssue(previous,/Transaction amount not isolated|Running balance mismatch/i);
      addIssue(previous,"Running balance continued on the next scanned page");
    }
  }
  let logical=rows[0].balance;
  removeIssue(rows[0],/Transaction amount not isolated|Running balance mismatch/i);
  addIssue(rows[0],"Opening balance row");
  for(let index=1;index<rows.length;index++){
    const row=rows[index],next=rows[index+1];
    if(!leadingRows.has(row)||row.accountBoundary){logical=row.balance||logical;continue;}
    const singleAmount=Number(row.debit>0)+Number(row.credit>0)===1;
    const extractedDelta=row.credit-row.debit;
    if(!row.balance&&singleAmount){
      row.balance=Math.round((logical+extractedDelta)*100)/100;
      addIssue(row,"Running balance continued across a scanned page boundary");
      logical=row.balance;continue;
    }
    if(!row.balance)continue;
    const balanceDelta=Math.round((row.balance-logical)*100)/100;
    if(!singleAmount){
      const nextSingle=!!next&&(Number(next.debit>0)+Number(next.credit>0)===1)&&!!next.balance;
      if(nextSingle){
        const nextDelta=next.credit-next.debit,candidateBalance=Math.round((next.balance-nextDelta)*100)/100;
        const candidateDelta=Math.round((candidateBalance-logical)*100)/100;
        if(Math.abs(candidateBalance-row.balance)>.11&&Math.abs(candidateDelta)>.001){
          row.balance=candidateBalance;setAmountFromDelta(row,candidateDelta);
          addIssue(row,"Running balance corrected from the following transaction");
          logical=row.balance;continue;
        }
      }
      if(Math.abs(balanceDelta)>.001)setAmountFromDelta(row,balanceDelta);
      logical=row.balance;continue;
    }
    const expected=Math.round((logical+extractedDelta)*100)/100,difference=Math.round((row.balance-expected)*100)/100;
    if(Math.abs(difference)<=.11){logical=row.balance;continue;}
    const sameDirection=Math.sign(balanceDelta)===Math.sign(extractedDelta);
    const closeAmount=sameDirection&&Math.abs(Math.abs(balanceDelta)-Math.abs(extractedDelta))<=Math.max(2,Math.abs(balanceDelta)*.015);
    if(closeAmount){
      setAmountFromDelta(row,balanceDelta);logical=row.balance;continue;
    }
    const nextDelta=next?next.credit-next.debit:0;
    const nextSingle=!!next&&(Number(next.debit>0)+Number(next.credit>0)===1)&&!!next.balance;
    if(nextSingle){
      const amountHypothesisError=Math.abs(next.balance-(expected+nextDelta));
      const balanceHypothesisError=Math.abs(next.balance-(row.balance+nextDelta));
      if(amountHypothesisError+.11<balanceHypothesisError){
        row.balance=expected;
        removeIssue(row,/Running balance mismatch/i);
        addIssue(row,"Running balance corrected from adjacent transactions");
        logical=row.balance;continue;
      }
      if(balanceHypothesisError+.11<amountHypothesisError){
        setAmountFromDelta(row,balanceDelta);logical=row.balance;continue;
      }
    }
    row.balance=expected;
    removeIssue(row,/Running balance mismatch/i);
    addIssue(row,"Running balance corrected from recognized transaction amount");
    logical=row.balance;
  }
  return rows;
}

export function parseStatementPage(chunks:StatementTextChunk[],pageNo:number,pageWidth:number,fileKey:string,previousHeader:Header|null=null):ParsedPage{
  const lines=groupLines(completeTrailingDateFragments(chunks)),detectedHeader=findHeader(lines)||inferHeaderFromTransactionRows(lines,pageWidth),baseHeader=detectedHeader||previousHeader;
  if(!baseHeader){
    const pageText=lines.map(line=>line.text).join(" ");
    const datedRows=lines.filter(line=>line.items.filter(item=>!!normalizeDateCandidate(item.text)).length>=2).length;
    const isAccountSummary=datedRows===0&&/(?:relationship|account)\s+summary|my accounts|loan accounts|term accounts|other deposits/i.test(pageText);
    return {rows:[] as ExtractedTransaction[],warning:isAccountSummary?"":`Page ${pageNo}: transaction header was not mapped`,header:null,leadingContinuation:""};
  }
  let header=baseHeader;
  if(!detectedHeader&&previousHeader&&isLeadingBalanceLayout(previousHeader)){
    const dateXs=lines.flatMap(line=>line.items.filter(item=>!!normalizeDateCandidate(item.text)).map(item=>item.x)).sort((a,b)=>a-b);
    const observedDateX=dateXs[Math.floor(dateXs.length/2)];
    const scale=observedDateX&&previousHeader.dateX?observedDateX/previousHeader.dateX:1;
    if(scale>=.75&&scale<=1.35&&Math.abs(scale-1)>.025){
      const scaled=(value:number|undefined)=>value===undefined?undefined:value*scale;
      header={...previousHeader,dateX:previousHeader.dateX*scale,valueDateX:scaled(previousHeader.valueDateX),narrationX:previousHeader.narrationX*scale,refX:scaled(previousHeader.refX),debitX:scaled(previousHeader.debitX),creditX:scaled(previousHeader.creditX),directionX:scaled(previousHeader.directionX),amountX:scaled(previousHeader.amountX),balanceX:scaled(previousHeader.balanceX)};
    }
    const amountEnds=lines.flatMap(line=>line.items
      .filter(item=>item.x>pageWidth*.55&&/\d[\d,]*\.\d{0,2}\b/.test(item.text.trim()))
      .map(item=>item.x+item.width));
    if(amountEnds.length>=4){
      let left=Math.min(...amountEnds),right=Math.max(...amountEnds);
      if(right-left>40){
        for(let iteration=0;iteration<6;iteration++){
          const midpoint=(left+right)/2,leftValues=amountEnds.filter(value=>value<=midpoint),rightValues=amountEnds.filter(value=>value>midpoint);
          if(!leftValues.length||!rightValues.length)break;
          left=leftValues.reduce((sum,value)=>sum+value,0)/leftValues.length;
          right=rightValues.reduce((sum,value)=>sum+value,0)/rightValues.length;
        }
        const midpoint=(left+right)/2;
        if(amountEnds.filter(value=>value<=midpoint).length>=2&&amountEnds.filter(value=>value>midpoint).length>=2){
          header={...header,debitEnd:left,creditEnd:right};
        }
      }
    }
  }
  // Bank of Baroda can place the end of one logical statement page above the
  // repeated header for the next logical page on the same physical PDF page.
  // Parse that upper continuation before cropping to the newly detected table.
  let continuationRows:ExtractedTransaction[]=[];
  const upperLines=detectedHeader&&previousHeader?lines.filter(line=>line.y>detectedHeader.top+1):[];
  if(detectedHeader&&previousHeader&&upperLines.some(line=>line.items.some(item=>!!normalizeDateCandidate(item.text)&&Math.abs(item.x-previousHeader.dateX)<45))){
    const upperChunks=upperLines.flatMap(line=>line.items);
    const continuation=parseStatementPage(upperChunks,pageNo,pageWidth,`${fileKey}-continuation`,previousHeader);
    continuationRows=continuation.rows;
  }
  const tableLines=detectedHeader?lines.filter(l=>l.y<header.bottom-1):lines;
  const dateTolerance=header.dateX>120?25:45;
  const anchorCandidates=tableLines.filter(line=>{
    const dateItem=line.items.find(item=>!!normalizeDateCandidate(item.text)&&Math.abs(item.x-header.dateX)<dateTolerance);
    return !!dateItem;
  });
  const anchors=anchorCandidates.filter((line,index)=>index===0||Math.abs(anchorCandidates[index-1].y-line.y)>7);
  if(!anchors.length){
    const pageText=lines.map(line=>line.text).join(" ");
    const isStatementSummary=/grand total|end of statement|legends? for transactions|(?:system|computer) generated statement|balance amount displayed in this statement|do not share your personal net banking/i.test(pageText);
    return {rows:continuationRows,warning:isStatementSummary||continuationRows.length?"":`Page ${pageNo}: no dated transaction rows found`,header,leadingContinuation:""};
  }
  const firstAnchor=anchors[0];
  const leadingCandidates=tableLines.filter(line=>line.y>firstAnchor.y+8);
  const splitYearLine=leadingCandidates.find(line=>line.items.some(item=>Math.abs(item.x-header.dateX)<45&&/^\d{2,4}$/.test(item.text.trim())));
  const leadingContinuationLines=splitYearLine?leadingCandidates.filter(line=>line.y<=splitYearLine.y+2):[];
  const leadingContinuationYs=new Set(leadingContinuationLines.map(line=>line.y));
  const continuationColumns=[header.refX,header.debitX,header.creditX,header.directionX,header.amountX,header.balanceX]
    .filter((value):value is number=>value!==undefined&&value>header.dateX+20);
  const continuationEnd=continuationColumns.length?Math.min(...continuationColumns)-3:pageWidth*.62;
  const leadingContinuation=clean(leadingContinuationLines.flatMap(line=>line.items)
    .filter(item=>item.x>=header.dateX+20&&item.x+item.width/2<continuationEnd&&!/^\d{2,4}$/.test(item.text.trim()))
    .sort((a,b)=>b.y-a.y||a.x-b.x).map(item=>item.text).join(" "));
  const ranges=boundsFor(header,pageWidth),rows:ExtractedTransaction[]=[];
  for(let index=0;index<anchors.length;index++){
    const anchor=anchors[index],prev=anchors[index-1],next=anchors[index+1];
    const splitDateAtStart=/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(anchor.items.slice(0,5).map(item=>item.text.trim()).join(""));
    const dottedDateLayout=/\d{1,2}\.\d{1,2}\.\d{2,4}/.test(anchor.text);
    const leadingBalanceLayout=isLeadingBalanceLayout(header);
    const pairedDateLayout=header.valueDateX!==undefined&&header.narrationX!==undefined&&header.valueDateX<header.narrationX;
    const denseSplitLayout=(header.dateX>120&&(header.debitX||999)<420)||splitDateAtStart||dottedDateLayout||leadingBalanceLayout||pairedDateLayout;
    const singleAmountLayout=header.directionX!==undefined&&header.amountX!==undefined;
    const firstRowTop=anchor.y+16;
    const separatedFromPrevious=!!prev&&prev.y-anchor.y>70,separatedFromNext=!!next&&anchor.y-next.y>70;
    const upper=denseSplitLayout
      ?(prev&&!separatedFromPrevious?(singleAmountLayout?Math.min(firstRowTop,(prev.y+anchor.y)/2):pairedDateLayout?firstRowTop:anchor.y+6):firstRowTop)
      :(prev&&!separatedFromPrevious?(prev.y+anchor.y)/2:firstRowTop);
    const lower=denseSplitLayout?(next&&!separatedFromNext?next.y+9:Math.max(0,anchor.y-50)):(next&&!separatedFromNext?(anchor.y+next.y)/2:Math.max(0,anchor.y-42));
    const regionLines=tableLines.filter(l=>l.y<=upper&&l.y>lower),accountBoundary=regionLines.some(l=>/account\s*number|opening balance|closing balance/i.test(l.text));
    const openingBeforeAnchor=regionLines.some(l=>l.y>anchor.y+5&&/\bopening balance\b/i.test(l.text));
    const dataLines=regionLines.filter(l=>!leadingContinuationYs.has(l.y)&&!(openingBeforeAnchor&&l.y>anchor.y+5)&&!/^\s*(?:opening balance|closing balance|page total|grand total)\b/i.test(l.text)&&!isFooterLine(l.text));
    const items=dataLines.flatMap(l=>l.items),source=clean(dataLines.map(l=>l.text).join(" "));
    const rawDates=source.match(new RegExp(DATE_RE.source,"g"))||[];
    const anchorDate=anchor.items.map(item=>normalizeDateCandidate(item.text)).find(Boolean)||"";
    const date=formatDate(anchorDate||rawDates[0]||anchor.text.match(DATE_RE)?.[1]||"",source),valueDate=formatDate(rawDates.find(raw=>raw.replace(/\s+/g,"")!==date.replace(/\s+/g,""))||date,source);
    let debit=0,credit=0,balance=0,usedGeometry=false;
    const structured=rowAmounts(items,header,source,ranges);debit=structured.debit;credit=structured.credit;balance=structured.balance;usedGeometry=structured.used;
    if(!usedGeometry&&ranges){debit=Math.abs(parseMoney(columnText(items,ranges.debit)));credit=Math.abs(parseMoney(columnText(items,ranges.credit)));balance=parseMoney(columnText(items,ranges.balance));usedGeometry=!!balance;}
    if(!balance&&!usedGeometry){const amounts=monetaryValues(source);if(amounts.length){balance=amounts.at(-1)||0;const amount=amounts.length>1?amounts.at(-2)||0:0;const creditCue=/\b(cr|credit|deposit|by transfer|rtgs cr|neft cr|cash deposit)\b/i.test(source);if(creditCue)credit=Math.abs(amount);else debit=Math.abs(amount);}}
    if(isGenuineOpeningBalanceRow(source,debit,credit,balance))continue;
    const narrationAfterBalance=!leadingBalanceLayout&&header.narrationX!==undefined&&header.balanceX!==undefined&&header.narrationX>header.balanceX;
    const directionAmountLayout=header.directionX!==undefined&&header.amountX!==undefined;
    const balanceLineYs=leadingBalanceLayout?groupLines(items)
      .filter(line=>SIGNED_BALANCE_RE.test(line.text))
      .map(line=>line.y):[];
    const narrationItems=items.filter(i=>{
      const x=i.x+i.width/2;
      const min=leadingBalanceLayout?(header.narrationX||header.dateX+35)-10
        :narrationAfterBalance?(header.narrationX||0)-20
        :directionAmountLayout&&header.narrationX!==undefined&&header.refX!==undefined?(header.refX+header.narrationX)/2-15
        :(header.narrationX!==undefined?Math.max(header.dateX,header.narrationX-30):header.dateX+35);
      const narrationColumns=[header.refX,header.debitX,header.creditX,header.directionX,header.amountX,header.balanceX]
        .filter((value):value is number=>value!==undefined&&value>(header.narrationX??min)+5);
      const nextNarrationColumn=narrationColumns.length?Math.min(...narrationColumns):undefined;
      const max=leadingBalanceLayout?(header.refX!==undefined?header.refX-5:(header.debitX||pageWidth*.62)-5)
        :narrationAfterBalance?pageWidth+10
        :nextNarrationColumn!==undefined?nextNarrationColumn-5
        :directionAmountLayout?(header.directionX||pageWidth*.75)-5
        :(header.debitX!==undefined?header.debitX-5:pageWidth*.62);
      return x>=min&&x<max&&!balanceLineYs.some(y=>Math.abs(i.y-y)<=2.2)
        &&!isDateOnly(i.text)&&!/^\d{1,4}$/.test(i.text)&&!/^[-–]$/.test(i.text);
    });
    let narration=clean(narrationItems.sort((a,b)=>b.y-a.y||a.x-b.x).map(i=>i.text).join(" "));
    if(!narration){
      narration=clean(dataLines.filter(line=>!SIGNED_BALANCE_RE.test(line.text)).map(line=>line.text).join(" ")
        .replace(new RegExp(DATE_RE.source,"g"),"").replace(MONEY_RE,"").replace(/\s+/g," "));
    }
    if(isStructuralRow(narration)||isAccountMetadataBlock(source)||(isBoilerplate(narration)&&!debit&&!credit))continue;
    if(!debit&&!credit&&!balance)continue;
    const refX=header.refX;
    const refColumns=[header.narrationX,header.debitX,header.creditX,header.directionX,header.amountX,header.balanceX]
      .filter((value):value is number=>refX!==undefined&&value!==undefined&&value>refX+5);
    const refUpper=leadingBalanceLayout?(header.debitX||pageWidth*.7)-5
      :refColumns.length?Math.min(...refColumns)-3:pageWidth+10;
    const ref=refX!==undefined?extractColumnRef(clean(items.filter(i=>i.x+i.width/2>=refX-25&&i.x+i.width/2<refUpper).map(i=>i.text).join(" "))):extractRef(narration);
    const ocrConfidence=rowOcrConfidence(items);
    let confidence=55+(usedGeometry?22:5)+(narration.length>4?8:0)+(date?7:0)+(balance!==0?6:0);const issues:string[]=[];if(!usedGeometry)issues.push("Column geometry fallback used");if(!narration)issues.push("Narration not detected");if(!debit&&!credit)issues.push("Transaction amount not isolated");if(debit&&credit)issues.push("Both debit and credit contain values");confidence=Math.min(99,confidence);if(ocrConfidence!==null){confidence=Math.min(confidence,Math.max(55,ocrConfidence));if(confidence<85)issues.push("OCR text should be verified");}
    rows.push({id:`${fileKey}-${pageNo}-${index}`,page:pageNo,date,valueDate,narration,ref,debit,credit,balance,confidence,validation:issues.length||confidence<85?"Review":"Valid",issue:issues.join("; "),source,accountBoundary});
  }
  const combinedRows=[...continuationRows,...rows];
  reconcileRunningBalances(combinedRows);
  return {rows:combinedRows,warning:"",header,leadingContinuation};
}

function scaledHeader(header:Header|null,fromWidth:number,toWidth:number){
  if(!header||!fromWidth||Math.abs(fromWidth-toWidth)<1)return header;
  const ratio=toWidth/fromWidth,scale=(value:number|undefined)=>value===undefined?undefined:value*ratio;
  return {
    top:header.top*ratio,bottom:header.bottom*ratio,dateX:header.dateX*ratio,
    valueDateX:scale(header.valueDateX),narrationX:scale(header.narrationX),refX:scale(header.refX),
    debitX:scale(header.debitX),creditX:scale(header.creditX),directionX:scale(header.directionX),
    amountX:scale(header.amountX),balanceX:scale(header.balanceX),
  };
}

export async function extractBankStatement(fileName:string,data:Uint8Array,password?:string,options:ExtractionOptions={}):Promise<ExtractionResult>{
  const pdfjs=await import("pdfjs-dist/legacy/build/pdf.mjs");
  if(typeof window!=="undefined"){
    const workerModule=await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc=workerModule.default;
  }
  const pdf=await pdfjs.getDocument({data,password}).promise;
  let bank="Bank pending confirmation",nativePages=0,scannedPages=0,ocrPages=0,ocrEngine:string|null=null,previousHeader:Header|null=null,previousHeaderWidth=0;const rows:ExtractedTransaction[]=[],warnings:string[]=[],leadingRows=new Set<ExtractedTransaction>(),pageContinuations=new Map<number,number>();
  try{
    for(let pageNo=1;pageNo<=pdf.numPages;pageNo++){
      const page=await pdf.getPage(pageNo),viewport=page.getViewport({scale:1}),content=await page.getTextContent();
      let chunks:StatementTextChunk[]=(content.items as PdfChunk[]).filter(i=>i.str?.trim()).map(i=>({text:clean(i.str),x:i.transform[4],y:i.transform[5],width:i.width||0}));
      let pageWidth=viewport.width;
      if(chunks.length<8){
        scannedPages++;
        if(!options.ocrPage){warnings.push(`Page ${pageNo}: scan-only page requires OCR`);continue;}
        try{
          const ocr=await options.ocrPage(page,pageNo);
          const normalizedOcr=normalizeOcrPageCoordinates(ocr,viewport.width,viewport.height);
          chunks=normalizedOcr.chunks.map(item=>({text:clean(item.text),x:item.x,y:item.y,width:item.width,confidence:item.confidence}));
          pageWidth=normalizedOcr.width;ocrPages++;ocrEngine=ocr.engine;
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
      if(parsed.leadingContinuation&&rows.length){
        const previousRow=rows.at(-1)!;
        previousRow.narration=clean(`${previousRow.narration} ${parsed.leadingContinuation}`);
        previousRow.source=clean(`${previousRow.source||""} ${parsed.leadingContinuation}`);
      }
      if(parsed.header){previousHeader=parsed.header;previousHeaderWidth=pageWidth;}
      if(parsed.header&&isLeadingBalanceLayout(parsed.header)){
        const continuation=pageLeadingBalance(chunks,parsed.header);
        if(continuation!==null)pageContinuations.set(pageNo,continuation);
        for(const row of parsed.rows)leadingRows.add(row);
      }
      rows.push(...parsed.rows);if(parsed.warning)warnings.push(parsed.warning);
    }
    reconcileLeadingBalanceRows(rows,leadingRows,pageContinuations);
    reconcileRunningBalances(rows);
    if(!rows.length&&(nativePages||ocrPages))warnings.unshift("No transaction rows passed structural validation");return {rows,pages:pdf.numPages,bank,nativePages,scannedPages,ocrPages,ocrEngine,warnings};
  }finally{
    await pdf.destroy();
  }
}
