import type { GeneralPdfTable, InvoiceSectionRole } from "./general-pdf-extractor.ts";

const clean=(value:string)=>value.replace(/[ \t]+/g," ").replace(/\s*\n\s*/g,"\n").trim();
const singleLine=(value:string)=>clean(value).replace(/\n+/g," ");
const value=(text:string,pattern:RegExp)=>singleLine(text.match(pattern)?.[1]||"");
const amountPattern=/^-?(?:₹|Rs\.?)?\s*\d[\d,]*(?:\.\d{1,2})?$/i;

function sectionText(section:GeneralPdfTable){
  if(section.kind==="text")return section.text||section.rows.map(row=>row[0]||"").join("\n");
  return [section.columns,...section.rows].map(row=>row.filter(Boolean).join(" ")).join("\n");
}

function labelledBlock(text:string,start:RegExp,end:RegExp){
  const match=text.match(new RegExp(`${start.source}\\s*:?\\s*([\\s\\S]*?)(?=${end.source})`,start.flags.includes("i")?"i":""));
  return clean(match?.[1]||"");
}

function normalizeItemRows(section:GeneralPdfTable){
  const rows:string[][]=[];
  for(const source of section.rows){
    const row=Array.from({length:4},(_,index)=>index===0?clean(source[index]||""):singleLine(source[index]||""));
    const hasNumeric=row.slice(1).some(cell=>amountPattern.test(cell));
    if(!hasNumeric&&row[0]&&rows.length){
      rows.at(-1)![0]=clean(`${rows.at(-1)![0]}\n${row[0]}`);
      continue;
    }
    if(row.some(Boolean))rows.push(row);
  }
  return rows;
}

function findInvoiceItems(sections:GeneralPdfTable[]){
  const table=sections.find(section=>section.kind==="table"
    &&section.columns.some(column=>/(?:description|particulars|item|service)/i.test(column))
    &&section.columns.some(column=>/(?:amount|value|total)/i.test(column)));
  if(!table)return [] as string[][];
  const indexes={
    description:Math.max(0,table.columns.findIndex(column=>/(?:description|particulars|item|service)/i.test(column))),
    quantity:table.columns.findIndex(column=>/(?:quantity|qty)/i.test(column)),
    rate:table.columns.findIndex(column=>/\brate\b|unit\s*price/i.test(column)),
    amount:table.columns.findIndex(column=>/(?:amount|value|total)/i.test(column)),
  };
  const remapped={...table,rows:table.rows.map(row=>[
    row[indexes.description]||"",
    indexes.quantity>=0?row[indexes.quantity]||"":"",
    indexes.rate>=0?row[indexes.rate]||"":"",
    indexes.amount>=0?row[indexes.amount]||"":"",
  ])};
  return normalizeItemRows(remapped);
}

function totalRows(text:string){
  const rows:string[][]=[];
  const matches=[
    ["Sub Total",/\bsub\s*total\s+([\d,]+(?:\.\d{1,2})?)/i],
    ["GST",/\n\s*GST\s*(?:\n|$)/i],
    ["CGST",/\bcgst\s*@?\s*([\d.]+%)?\s+([\d,]+(?:\.\d{1,2})?)/i],
    ["SGST",/\bsgst\s*@?\s*([\d.]+%)?\s+([\d,]+(?:\.\d{1,2})?)/i],
    ["IGST",/\bigst\s*@?\s*([\d.]+%)?\s+([\d,]+(?:\.\d{1,2})?)/i],
    ["Grand Total",/\bgrand\s+total(?:\s+\d+)?\s+([\d,]+(?:\.\d{1,2})?)/i],
  ] as const;
  for(const [label,pattern] of matches){
    const match=text.match(pattern);
    if(!match)continue;
    if(label==="GST")rows.push([label,"",""]);
    else if(/^[CIS]GST$/.test(label))rows.push([label,match[1]||"",match[2]||""]);
    else rows.push([label,"",match[1]||""]);
  }
  const allSubtotals=[...text.matchAll(/\bsub\s*total\s+([\d,]+(?:\.\d{1,2})?)/gi)];
  if(allSubtotals.length>1){
    const last=allSubtotals.at(-1)![1];
    const grandIndex=rows.findIndex(row=>row[0]==="Grand Total");
    rows.splice(grandIndex<0?rows.length:grandIndex,0,["Sub Total","",last]);
  }
  return rows;
}

function fieldRows(text:string){
  const supplier=labelledBlock(text,/\bFROM\b/i,/\bInvoice\s*(?:No\.?|Number|To\.?)/i);
  const customer=labelledBlock(text,/\bInvoice\s+To\.?/i,/\bService\s+Category\b|\bGST(?:IN|\s+NO)\b|\bRegistration\s+(?:Number|No\.?)\b|\bCode\s*\/?\s*Description\b/i)
    .replace(/^[:.\s]+/,"");
  const fields=[
    ["Supplier",supplier],
    ["Customer",customer],
    ["Invoice number",value(text,/\binvoice\s*(?:no\.?|number)\s*[:.-]?\s*([A-Z0-9][A-Z0-9./_-]*)/i)],
    ["Invoice date",value(text,/\bdate\s*[:.-]\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i)],
    ["Service category",value(text,/\bservice\s+category\s*:\s*([^\n]+)/i)],
    ["Supplier GSTIN",value(text,/\bGST(?:IN|\s+NO\.?)\s*[:.-]?\s*([0-9]{2}[A-Z0-9]{13})/i)],
    ["Supplier PAN",value(text,/\bPAN\s*(?:No\.?)?\s*[:.-]?\s*([A-Z]{5}[0-9]{4}[A-Z])/i)],
    ["SAC / HSN",value(text,/\b(?:SAC|HSN)\s*(?:No\.?)?\s*[:.-]?\s*([0-9]{4,8})/i)],
    ["Registration number",value(text,/\bregistration\s*(?:number|no\.?)?\s*[:.-]?\s*([A-Z0-9]{10,18})/i)],
  ];
  return fields.filter(row=>row[1]);
}

export function hasInvoiceSections(sections:GeneralPdfTable[]){
  return sections.some(section=>Boolean(section.invoiceRole));
}

export function invoiceSections(sections:GeneralPdfTable[]){
  const text=clean(sections.map(section=>sectionText(section)).filter(Boolean).join("\n"));
  const signals=[
    /\btax\s+invoice\b/i,/\binvoice\s*(?:no\.?|number)\b/i,/\bGST(?:IN|\s+NO\.?)\b/i,
    /\bgrand\s+total\b/i,/\bamount\s+in\s*\(/i,/\bquantity\b/i,
  ].filter(pattern=>pattern.test(text)).length;
  if(signals<3)return null;
  const items=findInvoiceItems(sections),headers=fieldRows(text),totals=totalRows(text);
  if(!headers.length||!items.length||!totals.length)return null;
  const words=value(text,/(?:total\s+invoice\s+value\s+in\s+words[^:]*:\s*)([\s\S]*?)(?=\bpayment\s+terms\b|\bterms\b|\bFOR\.?\b|$)/i);
  const terms=value(text,/(?:payment\s+terms|terms\s*(?:and|&)\s*conditions?)\s*:\s*([^\n]+)/i);
  const notes=[
    ["Amount in words",words],
    ["Payment terms",terms],
    ["Signatory",/authori[sz]ed\s+signatory/i.test(text)?"Authorised Signatory":""],
  ].filter(row=>row[1]);
  const sourcePages=[...new Set(sections.flatMap(section=>section.sourcePages||[section.page]))].sort((a,b)=>a-b);
  const confidence=Math.min(...sections.map(section=>section.cellConfidence??section.confidence));
  const reviewRequired=sections.some(section=>section.reviewRequired)||confidence<88;
  const common={page:sourcePages[0]||1,sourcePages,confidence,cellConfidence:confidence,structureConfidence:94,reviewRequired};
  const make=(role:InvoiceSectionRole,title:string,columns:string[],rows:string[][])=>({
    ...common,id:`invoice-${role}`,kind:"table" as const,title,columns,rows,invoiceRole:role,
    fallbackReason:reviewRequired?"One or more source fields require comparison with the PDF":undefined,
  });
  return [
    make("header","Invoice header",["Field","Value"],headers),
    make("items","Invoice line items",["Code / Description","Quantity","Rate (Rs.)","Amount In (Rs.)"],items),
    make("totals","Tax and totals",["Total","Rate","Amount (Rs.)"],totals),
    make("notes","Invoice notes and authorization",["Field","Value"],notes),
  ] satisfies GeneralPdfTable[];
}
