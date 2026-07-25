import type { GeneralPdfTable } from "./general-pdf-extractor.ts";

export type SensitiveDocumentFinding={
  kind:"Aadhaar"|"PAN"|"SSN"|"Government ID"|"Identity profile";
  reason:string;
};

const aadhaar=/\b(?:\d[ -]?){11}\d\b/g;
const pan=/\b[A-Z]{5}\d{4}[A-Z]\b/gi;
const ssn=/\b\d{3}-\d{2}-\d{4}\b/g;
const idCue=/\b(?:aadhaar|aadhar|unique identification|government of india|permanent account number|social security|identity card|national id|passport)\b/i;
const dobCue=/\b(?:date of birth|dob|birth date)\b/i;
const nameCue=/\b(?:name|full name|father(?:'s)? name|mother(?:'s)? name)\b/i;

export function documentText(sections:GeneralPdfTable[]){
  return sections.flatMap(section=>[
    section.title,
    ...section.columns,
    ...(section.kind==="text"?[(section.text||"")]:section.rows.flat()),
  ]).join("\n");
}

export function detectSensitiveDocument(sections:GeneralPdfTable[]):SensitiveDocumentFinding[]{
  const text=documentText(sections),findings:SensitiveDocumentFinding[]=[];
  if(/\b(?:aadhaar|aadhar|unique identification|government of india)\b/i.test(text)&&aadhaar.test(text))findings.push({kind:"Aadhaar",reason:"Aadhaar-style identifier and government-ID cues detected"});
  aadhaar.lastIndex=0;
  if(/\b(?:pan|permanent account number|income tax department)\b/i.test(text)&&pan.test(text))findings.push({kind:"PAN",reason:"PAN-style identifier and tax-ID cues detected"});
  pan.lastIndex=0;
  if(ssn.test(text))findings.push({kind:"SSN",reason:"US Social Security number pattern detected"});
  ssn.lastIndex=0;
  if(idCue.test(text)&&!findings.length)findings.push({kind:"Government ID",reason:"Government or national identity-document language detected"});
  if(dobCue.test(text)&&nameCue.test(text)&&/\b(?:photo|sex|gender|address|identity)\b/i.test(text))findings.push({kind:"Identity profile",reason:"Name, date-of-birth, and identity attributes appear together"});
  return findings.filter((finding,index)=>findings.findIndex(item=>item.kind===finding.kind)===index);
}

function maskDigits(value:string,visible=4){
  const digits=value.replace(/\D/g,"");
  if(digits.length<=visible)return "•".repeat(Math.max(4,digits.length));
  let retained=digits.length-visible;
  return value.replace(/\d/g,digit=>retained-->0?"•":digit);
}

export function maskSensitiveValue(value:string){
  let result=value;
  result=result.replace(/\b(?:\d[ -]?){11}\d\b/g,match=>maskDigits(match));
  result=result.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi,match=>`${match.slice(0,2)}•••${match.slice(-3)}`);
  result=result.replace(/\b\d{3}-\d{2}-\d{4}\b/g,match=>`•••-••-${match.slice(-4)}`);
  return result;
}
