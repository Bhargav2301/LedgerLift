export type PatternTransaction={
  page:number;
  date:string;
  narration:string;
  ref:string;
  debit:number;
  credit:number;
  balance:number;
};

export type PatternSheetId=
  |"recurring"
  |"cash"
  |"interest_credits"
  |"charges_fees"
  |"reversals"
  |"round_amounts";

export type PatternMatch={index:number;reason:string;group?:string};
export type PatternSheetDefinition={
  id:PatternSheetId;
  name:string;
  description:string;
  caution?:string;
  matches:PatternMatch[];
};

const electronic=/\b(?:upi|imps|neft|rtgs|ach|ecs|pos|atm|card|netbank|internet|ib\s+itg|razorpay|billdesk)\b/i;
const cashNarration=/\bcash\b/i;
const cashExclusion=/\b(?:withdraw|csw|cash\s+handling|atm)\b/i;
const interestCredit=/\b(?:interest|int\.?|credit\s+interest|savings\s+interest)\b/i;
const charges=/\b(?:charge|charges|fee|commission|gst|folio|penalty|debit\s+interest|interest\s+capitali[sz]ed)\b/i;
const reversal=/\b(?:reversal|reversed|rev\b|return|returned|correction|refund)\b/i;
const recurringKeyword=/\b(?:salary|emi|loan|sip|mutual\s+fund|rent|gst|tds|tax|standing\s+instruction|si\b|insurance|subscription|mandate|ach|ecs)\b/i;

function parseDate(value:string){
  const match=value.trim().replace(/\s*([/-])\s*/g,"$1").match(/^(\d{1,2})[/-](\d{1,2}|[A-Za-z]{3})[/-](\d{2,4})$/);
  if(!match)return null;
  const names=["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
  const month=/^\d+$/.test(match[2])?Number(match[2]):names.indexOf(match[2].toLowerCase())+1;
  const year=match[3].length===2?2000+Number(match[3]):Number(match[3]),day=Number(match[1]);
  if(!month||month>12||day<1||day>31)return null;
  return new Date(Date.UTC(year,month-1,day));
}

function signature(value:string){
  return value.toLowerCase()
    .replace(/\b\d{6,}\b/g," ")
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/g," ")
    .replace(/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/g," ")
    .replace(/[^a-z]+/g," ")
    .replace(/\b(?:payment|transfer|transaction|online|bank|ref|reference|to|from|the|for|via)\b/g," ")
    .replace(/\s+/g," ").trim().split(" ").slice(0,7).join(" ");
}

function amount(row:PatternTransaction){return row.debit||row.credit;}
function side(row:PatternTransaction){return row.credit>0?"credit":row.debit>0?"debit":"unknown";}
function daysBetween(left:Date,right:Date){return Math.round(Math.abs(right.getTime()-left.getTime())/86400000);}

function recurringMatches(rows:PatternTransaction[]){
  const groups=new Map<string,{index:number;row:PatternTransaction;date:Date|null}[]>();
  rows.forEach((row,index)=>{
    const key=`${signature(row.narration)}|${side(row)}`;
    if(key.startsWith("|")||side(row)==="unknown")return;
    const items=groups.get(key)||[];items.push({index,row,date:parseDate(row.date)});groups.set(key,items);
  });
  const matches:PatternMatch[]=[];
  for(const [key,items] of groups){
    if(items.length<3)continue;
    const dated=items.filter(item=>item.date).sort((a,b)=>(a.date?.getTime()||0)-(b.date?.getTime()||0));
    const intervals=dated.slice(1).map((item,index)=>daysBetween(dated[index].date as Date,item.date as Date));
    const regular=intervals.length>=2&&intervals.filter(days=>days>=26&&days<=33||days>=82&&days<=98||days>=350&&days<=380).length/intervals.length>=.6;
    const values=items.map(item=>amount(item.row)).filter(value=>value>0),average=values.reduce((sum,value)=>sum+value,0)/Math.max(1,values.length);
    const similar=values.length>=3&&values.filter(value=>Math.abs(value-average)<=Math.max(1,average*.08)).length/values.length>=.67;
    const keyword=items.some(item=>recurringKeyword.test(item.row.narration));
    if(!regular&&!similar&&!keyword)continue;
    const label=key.split("|")[0]||"recurring counterparty";
    const reason=[regular?"regular date interval":"",similar?"similar amount":"",keyword?"recurring narration cue":""].filter(Boolean).join(" + ");
    items.forEach(item=>matches.push({index:item.index,group:label,reason:`${reason}; ${side(item.row)} pattern (${items.length} occurrences)`}));
  }
  return matches.sort((a,b)=>a.index-b.index);
}

export function analyzeTransactionPatterns(rows:PatternTransaction[]):PatternSheetDefinition[]{
  const recurring=recurringMatches(rows);
  const cash=rows.flatMap((row,index)=>{
    const confirmed=row.credit>0&&cashNarration.test(row.narration)&&!cashExclusion.test(row.narration);
    const missingReference=!row.ref.trim();
    if(!confirmed&&!missingReference)return [];
    const reason=confirmed?"Confirmed cash narration on a credit row":electronic.test(row.narration)
      ?"No cheque reference; electronic narration means this is only a cash candidate"
      :"No cheque reference; classified as a cash candidate by the requested rule";
    return [{index,reason}];
  });
  const interest=rows.flatMap((row,index)=>row.credit>0&&interestCredit.test(row.narration)?[{index,reason:"Credit-side interest narration"}]:[]);
  const fees=rows.flatMap((row,index)=>row.debit>0&&charges.test(row.narration)?[{index,reason:"Debit-side charge, fee, tax, or capitalized-interest narration"}]:[]);
  const reversals=rows.flatMap((row,index)=>{
    if(reversal.test(row.narration))return [{index,reason:"Reversal, return, correction, or refund narration"}];
    const date=parseDate(row.date),rowAmount=amount(row);
    if(!date||!rowAmount)return [];
    const pair=rows.find((candidate,candidateIndex)=>{
      if(candidateIndex===index||side(candidate)===side(row)||Math.abs(amount(candidate)-rowAmount)>.01)return false;
      const candidateDate=parseDate(candidate.date);
      return Boolean(candidateDate&&daysBetween(date,candidateDate)<=2&&signature(candidate.narration)===signature(row.narration));
    });
    return pair?[{index,reason:"Opposite-side equal amount found within two days"}]:[];
  });
  const round=rows.flatMap((row,index)=>{
    const value=amount(row);
    return value>=1000&&value%1000===0?[{index,reason:`Round ${side(row)} amount in multiples of ₹1,000`}]:[];
  });
  return [
    {id:"recurring",name:"Recurring Transactions",description:"Repeated counterparty/signature groups with at least three occurrences and regular timing, similar amounts, or recurring narration cues.",matches:recurring},
    {id:"cash",name:"Cash & No-Cheque",description:"Confirmed cash deposits plus rows with no cheque/reference value.",caution:"A missing cheque number does not prove cash. Electronic-payment rows remain labelled as candidates.",matches:cash},
    {id:"interest_credits",name:"Interest Credits",description:"Credit-side rows with interest narration cues.",matches:interest},
    {id:"charges_fees",name:"Charges & Fees",description:"Debit-side bank charges, fees, taxes, penalties, and capitalized-interest rows.",matches:fees},
    {id:"reversals",name:"Reversals & Returns",description:"Narration-based reversals plus equal opposite-side pairs within two days.",matches:reversals},
    {id:"round_amounts",name:"Round Amounts",description:"Debit or credit values of at least ₹1,000 in exact multiples of ₹1,000.",matches:round},
  ];
}
