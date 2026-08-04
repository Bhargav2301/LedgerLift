import {strFromU8,strToU8,unzipSync,zipSync} from "fflate";

export type WorkbookScalar=string|number|boolean|null;
export type SourceKind="b2b-spares"|"b2b-labour"|"b2c-spares"|"b2c-labour"|"tractor-sale"|"generic";
export type TargetKind="b2b"|"b2c-hsn"|"generic";

export type SourceColumn={id:string;index:number;name:string;label:string;normalized:string};
export type ParsedRow={rowNumber:number;cells:WorkbookScalar[]};
export type ParsedSheet={
  id:string;name:string;displayName:string;path:string;headerRow:number;headers:SourceColumn[];rows:ParsedRow[];
  prefixRowsXml:string;headerStyles:number[];dataStyles:number[];sourceXml:string;
};
export type ParsedWorkbook={name:string;fileIndex:number;sheets:ParsedSheet[]};
export type SourceOccurrence={fileIndex:number;fileName:string;sheetName:string;rows:ParsedRow[];headers:SourceColumn[]};
export type SourceGroup={id:string;label:string;kind:SourceKind;headers:SourceColumn[];occurrences:SourceOccurrence[];unusedHeaders:string[]};
export type TargetSheet={id:string;name:string;kind:TargetKind;sheet:ParsedSheet};
export type MappingEntry={
  id:string;targetId:string;targetName:string;targetColumnId:string;targetColumn:string;targetIndex:number;groupId:string;groupLabel:string;
  selected:string;confidence:number;reviewed:boolean;included:boolean;role:SemanticRole;
};
export type MappingAnalysis={template:ParsedWorkbook;sources:ParsedWorkbook[];targets:TargetSheet[];groups:SourceGroup[];mappings:MappingEntry[];gstProfile:boolean};
export type MappingIssue={kind:"excluded"|"review"|"info";message:string;targetName?:string;classification?:string;gstin?:string;gstinStatus?:string;fileName?:string;sheetName?:string;rowNumber?:number};
export type OutputCell={value?:WorkbookScalar;formula?:string};
export type FormulaOptionId="invoice-value"|"hsn-rate-lookup"|"customer-gstin-lookup"|"reconciliation"|"duplicate-checks"|"gst-calculation"|"gstin-validation"|"classification"|"quantity-net"|"cess-round-off";
export type FormulaOptions=Record<FormulaOptionId,boolean>;
export type FormulaOptionDefinition={id:FormulaOptionId;label:string;description:string;recommended?:boolean};
export type DuplicateSummary={
  targetName:string;key:string;gstin:string;receiver:string;invoice:string;date:WorkbookScalar;hsn:string;rates:number[];
  sourceRows:number;detailRows:number;invoiceValue:number;taxable:number;igst:number;cgst:number;sgst:number;cess:number;roundOff:number;netTotal:number;invoiceVariance:number;status:string;
};
export type ProcessedTarget={target:TargetSheet;rows:OutputCell[][];values:WorkbookScalar[][];sourceRows:number;skippedRows:number;reviewRows:number;sourceTaxable:number;sourceGst:number;outputTaxable:number;outputGst:number};
export type ProcessedWorkbook={targets:ProcessedTarget[];issues:MappingIssue[];duplicateSummaries:DuplicateSummary[];sourceRows:number;outputRows:number;excludedRows:number;reviewRows:number;supportSheetCount:number;formulaOptions:FormulaOptions};

type SemanticRole="gstin"|"receiver"|"invoice"|"date"|"invoiceValue"|"rate"|"taxable"|"hsn"|"quantity"|"igst"|"cgst"|"sgst"|"cess"|"roundOff"|"unitRate"|"discount"|"lineTotal"|"other";

const XML_HEADER='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const DERIVED=[
  {id:"$derived:line-total",label:"Calculated: taxable value + GST"},
  {id:"$derived:tax-rate",label:"Derived: GST rate"},
  {id:"$derived:one",label:"Constant: 1"},
  {id:"$derived:blank",label:"Intentional blank"},
];

export const FORMULA_OPTION_DEFINITIONS:FormulaOptionDefinition[]=[
  {id:"invoice-value",label:"Invoice value from taxable value and GST",description:"Keeps invoice totals formula-linked to taxable value, GST, cess, and round-off where those columns exist.",recommended:true},
  {id:"hsn-rate-lookup",label:"GST rate and HSN master lookup",description:"Adds an HSN-rate master and visible VLOOKUP checks for conflicting GST rates."},
  {id:"customer-gstin-lookup",label:"Customer name and GSTIN master lookup",description:"Adds a customer master and visible VLOOKUP checks for customer-name conflicts."},
  {id:"reconciliation",label:"Reconciliation and source-output variance",description:"Compares accepted source totals with formula-linked output totals.",recommended:true},
  {id:"duplicate-checks",label:"Duplicate consolidation and checks",description:"Merges duplicate invoice/HSN rows by GST rate and adds a separate non-posting Duplicate Summary.",recommended:true},
  {id:"gst-calculation",label:"CGST / SGST / IGST calculation",description:"Shows expected GST and variances against the mapped tax amounts.",recommended:true},
  {id:"gstin-validation",label:"GSTIN format and checksum validation",description:"Checks the 15-character structure and Mod-36 check digit without an external lookup.",recommended:true},
  {id:"classification",label:"B2B / B2C classification",description:"Shows the classification rule while retaining invalid GSTIN rows already declared as B2B."},
  {id:"quantity-net",label:"Quantity x rate - discount",description:"Adds a visible net-line formula when the template contains quantity, unit-rate, and discount fields."},
  {id:"cess-round-off",label:"Cess and round-off calculation",description:"Includes mapped cess and round-off in expected invoice totals and variance checks."},
];
export const DEFAULT_FORMULA_OPTIONS=Object.fromEntries(FORMULA_OPTION_DEFINITIONS.map(option=>[option.id,true])) as FormulaOptions;

const clean=(value:unknown)=>String(value??"").replace(/\s+/g," ").trim();
const normalize=(value:unknown)=>clean(value).toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g,"");
const decodeXml=(value:string)=>value.replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,"&");
const esc=(value:unknown)=>String(value??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const attr=(source:string,name:string)=>decodeXml(source.match(new RegExp(`(?:^|\\s)${name.replace(":","\\:")}="([^"]*)"`))?.[1]||"");
const bytesText=(files:Record<string,Uint8Array>,path:string)=>files[path]?strFromU8(files[path]):"";
const lettersToIndex=(letters:string)=>letters.toUpperCase().split("").reduce((sum,char)=>sum*26+char.charCodeAt(0)-64,0)-1;
export const columnLetters=(index:number)=>{let value=index+1,out="";while(value){value--;out=String.fromCharCode(65+(value%26))+out;value=Math.floor(value/26);}return out;};

function parseSharedStrings(xml:string){
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(match=>[...match[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(part=>decodeXml(part[1])).join(""));
}
function parseCellValue(cellAttrs:string,body:string,shared:string[]):WorkbookScalar{
  const type=attr(cellAttrs,"t");
  if(type==="inlineStr")return [...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(part=>decodeXml(part[1])).join("");
  const raw=body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1];
  if(raw===undefined)return null;
  if(type==="s")return shared[Number(raw)]??"";
  if(type==="str"||type==="e")return decodeXml(raw);
  if(type==="b")return raw==="1";
  const numeric=Number(raw);return Number.isFinite(numeric)?numeric:decodeXml(raw);
}
function parseRows(sheetXml:string,shared:string[]){
  const rows:{rowNumber:number;cells:WorkbookScalar[];styles:number[];xml:string}[]=[];
  for(const match of sheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)){
    const rowNumber=Number(attr(match[1],"r"))||rows.length+1,cells:WorkbookScalar[]=[],styles:number[]=[];
    for(const cell of match[2].matchAll(/<c\b([^>]*)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g)){
      const cellAttrs=cell[1]||cell[2]||"",body=cell[3]||"",ref=attr(cellAttrs,"r"),letters=ref.match(/[A-Z]+/i)?.[0];if(!letters)continue;
      const index=lettersToIndex(letters);cells[index]=parseCellValue(cellAttrs,body,shared);styles[index]=Number(attr(cellAttrs,"s"))||0;
    }
    rows.push({rowNumber,cells,styles,xml:match[0]});
  }
  return rows;
}
function headerScore(row:{rowNumber:number;cells:WorkbookScalar[]}){
  const values=row.cells.map(clean).filter(Boolean);if(values.length<2)return -1;
  const words=values.filter(value=>/[a-z]/i.test(value)).length;
  const known=values.filter(value=>/(date|gst|invoice|account|name|hsn|quantity|qty|taxable|amount|rate|particular|voucher|value)/i.test(value)).length;
  return values.length+words*1.5+known*4-row.rowNumber*.04;
}
function headerColumns(values:WorkbookScalar[]){
  const counts=new Map<string,number>();
  return values.map((value,index)=>{
    const name=clean(value);if(!name)return null;const normalized=normalize(name),count=(counts.get(normalized)||0)+1;counts.set(normalized,count);
    return {id:String(index),index,name,label:count>1?`${name} (${count})`:name,normalized} satisfies SourceColumn;
  }).filter((value):value is SourceColumn=>Boolean(value));
}
function normalizeSheetPath(target:string){const cleaned=target.replace(/^\//,"");return cleaned.startsWith("xl/")?cleaned:`xl/${cleaned.replace(/^\.\//,"")}`;}

export function parseAuditWorkbook(bytes:Uint8Array,name:string,fileIndex=0):ParsedWorkbook{
  const files=unzipSync(bytes),workbookXml=bytesText(files,"xl/workbook.xml"),relsXml=bytesText(files,"xl/_rels/workbook.xml.rels");
  if(!workbookXml||!relsXml)throw new Error(`${name} is not a readable Excel workbook`);
  const shared=parseSharedStrings(bytesText(files,"xl/sharedStrings.xml"));
  const relationships=new Map([...relsXml.matchAll(/<Relationship\b([^>]*)\/>/g)].map(match=>[attr(match[1],"Id"),normalizeSheetPath(attr(match[1],"Target"))]));
  const sheets:ParsedSheet[]=[];
  for(const match of workbookXml.matchAll(/<sheet\b([^>]*)\/>/g)){
    const sheetName=attr(match[1],"name"),id=attr(match[1],"r:id"),path=relationships.get(id);if(!path||!files[path])continue;
    const sourceXml=bytesText(files,path),parsedRows=parseRows(sourceXml,shared),candidate=parsedRows.slice(0,30).map(row=>({row,score:headerScore(row)})).sort((a,b)=>b.score-a.score)[0];
    if(!candidate||candidate.score<0)continue;
    const header=candidate.row,headers=headerColumns(header.cells),next=parsedRows.find(row=>row.rowNumber>header.rowNumber),prefixRowsXml=parsedRows.filter(row=>row.rowNumber<=header.rowNumber).map(row=>row.xml).join("");
    sheets.push({id:`${fileIndex}:${id}`,name:sheetName,displayName:sheetName.trim()||sheetName,path,headerRow:header.rowNumber,headers,rows:parsedRows.filter(row=>row.rowNumber>header.rowNumber).map(row=>({rowNumber:row.rowNumber,cells:row.cells})),prefixRowsXml,headerStyles:header.styles,dataStyles:next?.styles||[],sourceXml});
  }
  if(!sheets.length)throw new Error(`${name} has no usable worksheet headers`);
  return {name,fileIndex,sheets};
}

function sourceKind(name:string):SourceKind{
  const value=normalize(name);
  if(value.includes("tractor")&&value.includes("sale")&&!value.includes("purchase")&&!value.includes("pur"))return "tractor-sale";
  const b2b=value.includes("b2b"),b2c=value.includes("b2c"),spares=value.includes("spar"),labour=value.includes("lab")||value.includes("labur");
  if(b2b&&spares)return "b2b-spares";if(b2b&&labour)return "b2b-labour";if(b2c&&spares)return "b2c-spares";if(b2c&&labour)return "b2c-labour";return "generic";
}
function targetKind(name:string):TargetKind{const value=normalize(name);if(value.includes("b2b"))return "b2b";if(value.includes("b2c")&&value.includes("hsn"))return "b2c-hsn";return "generic";}
function groupLabel(kind:SourceKind,name:string){return ({"b2b-spares":"B2B spares","b2b-labour":"B2B labour","b2c-spares":"B2C spares","b2c-labour":"B2C labour","tractor-sale":"Tractor sales",generic:name.trim()} as Record<SourceKind,string>)[kind];}
function roleFor(header:string):SemanticRole{
  const value=normalize(header);
  if(value.includes("gstin")||value.includes("gstno")||value.includes("gstnumber"))return "gstin";
  if(value.includes("receiver")||value.includes("customer")||value.includes("particular")||value==="account"||value.includes("partyname"))return "receiver";
  if(value.includes("invoice")&&(value.includes("number")||value.includes("no")))return "invoice";
  if(value==="date"||value.includes("invoicedate"))return "date";
  if(value.includes("invoicevalue")||value.includes("totalvalue"))return "invoiceValue";
  if(value==="rate"||value.includes("gstrate")||value.includes("rateoftax"))return "rate";
  if(value.includes("taxable")||value.includes("assble")||value.includes("assessable"))return "taxable";
  if(value.includes("hsn"))return "hsn";
  if(value.includes("quantity")||value==="qty"||value.includes("totalquantity"))return "quantity";
  if(value.includes("integratedtax")||value==="igst"||value.includes("igstamount"))return "igst";
  if(value.includes("centraltax")||value==="cgst"||value.includes("cgstamount"))return "cgst";
  if(value.includes("statetax")||value.includes("stateuttax")||value==="sgst"||value.includes("sgstamount"))return "sgst";
  if(value.includes("cess"))return "cess";
  if(value.includes("roundoff")||value.includes("rounding"))return "roundOff";
  if(value.includes("discount"))return "discount";
  if(value.includes("unitrate")||value.includes("unitprice")||value.includes("priceperunit")||value.includes("salerate"))return "unitRate";
  if(value.includes("linetotal")||value.includes("netline")||value.includes("netamount"))return "lineTotal";
  return "other";
}
function findColumn(group:SourceGroup,predicate:(column:SourceColumn)=>boolean,ordinal=1){return group.headers.filter(predicate)[ordinal-1]?.id||"";}
function suggestedSelection(role:SemanticRole,group:SourceGroup){
  const kind=group.kind,second=kind.endsWith("spares")?2:1;
  const exact=(...names:string[])=>findColumn(group,column=>names.some(name=>column.normalized===normalize(name)));
  if(role==="gstin")return exact("GSTIN","GST Nos","GST Number")||findColumn(group,column=>column.normalized.includes("gst"));
  if(role==="receiver")return exact("Account","Particulars","Receiver Name","Customer Name");
  if(role==="invoice")return findColumn(group,column=>column.normalized.endsWith("vno")||column.normalized.includes("invoiceno")||column.normalized.includes("invoicenumber"));
  if(role==="date")return exact("Date","Invoice date");
  if(role==="hsn")return findColumn(group,column=>column.normalized.includes("hsn"));
  if(role==="quantity")return exact("Quantity","Qty","Total Quantity")||(kind==="tractor-sale"?"$derived:one":"");
  if(role==="taxable")return findColumn(group,column=>column.normalized.includes("taxablevalue")||column.normalized.includes("assblevalue"),kind.includes("spares")?2:1)||findColumn(group,column=>column.normalized.includes("taxable"));
  if(role==="rate")return findColumn(group,column=>column.normalized.includes("gstrate")||column.normalized.includes("rateoftax"),second)||findColumn(group,column=>column.normalized.includes("gstrate")||column.normalized.includes("rateoftax"))||(kind==="tractor-sale"?"$derived:tax-rate":"");
  if(role==="invoiceValue")return kind==="tractor-sale"?exact("INVOICE VALUE","Total Invoice Value"):(exact("NET Amount","Total Amount")||"$derived:line-total");
  const taxName=role.toUpperCase();
  if(role==="cgst"||role==="sgst"||role==="igst")return findColumn(group,column=>column.normalized.includes(taxName.toLowerCase())&&(column.normalized.includes("amt")||column.normalized.includes("amount")),second)||findColumn(group,column=>column.normalized.startsWith(taxName.toLowerCase()));
  if(role==="cess")return findColumn(group,column=>column.normalized.includes("cess")&&(column.normalized.includes("amt")||column.normalized.includes("amount")))||findColumn(group,column=>column.normalized.includes("cess"));
  if(role==="roundOff")return findColumn(group,column=>column.normalized.includes("roundoff")||column.normalized.includes("rounding"));
  if(role==="unitRate")return exact("Unit Rate","Unit Price","Price per unit","Sale Rate");
  if(role==="discount")return findColumn(group,column=>column.normalized.includes("discount"));
  if(role==="lineTotal")return exact("Line Total","Net Line Value","NET Amount","Total Amount");
  return "";
}
function compatibility(target:ParsedSheet,source:ParsedSheet){
  const targetRoles=new Set(target.headers.map(column=>roleFor(column.name)).filter(role=>role!=="other")),sourceRoles=new Set(source.headers.map(column=>roleFor(column.name)).filter(role=>role!=="other"));
  const overlap=[...targetRoles].filter(role=>sourceRoles.has(role)).length;return overlap/Math.max(1,targetRoles.size);
}
function inferredBranchRows(sheet:ParsedSheet){
  const gstin=sheet.headers.find(column=>roleFor(column.name)==="gstin"),hsn=sheet.headers.find(column=>roleFor(column.name)==="hsn"),taxable=sheet.headers.filter(column=>roleFor(column.name)==="taxable"),labour=sheet.headers.find(column=>column.normalized.includes("labouramount")||column.normalized.includes("laboramount")),spares=sheet.headers.find(column=>column.normalized.includes("sparesamount"));
  if(!gstin||!hsn||(!labour&&!spares)||!taxable.length)return [] as {kind:SourceKind;rows:ParsedRow[]}[];
  const buckets=new Map<SourceKind,ParsedRow[]>(),push=(kind:SourceKind,row:ParsedRow)=>buckets.set(kind,[...(buckets.get(kind)||[]),row]);
  for(const row of sheet.rows){
    const customer=isValidGstin(row.cells[gstin.index])?"b2b":"b2c",labourValue=numberValue(labour?row.cells[labour.index]:taxable[0]?row.cells[taxable[0].index]:null),sparesValue=numberValue(spares?row.cells[spares.index]:taxable[1]?row.cells[taxable[1].index]:null);
    if(labourValue)push(`${customer}-labour` as SourceKind,row);
    if(sparesValue||!labourValue)push(`${customer}-spares` as SourceKind,row);
  }
  return [...buckets].map(([kind,rows])=>({kind,rows}));
}

export function analyzeAuditMappings(template:ParsedWorkbook,sources:ParsedWorkbook[]):MappingAnalysis{
  const targets=template.sheets.map(sheet=>({id:sheet.id,name:sheet.displayName,kind:targetKind(sheet.displayName),sheet}));
  const gstProfile=targets.some(target=>target.kind==="b2b")&&targets.some(target=>target.kind==="b2c-hsn");
  const groupsById=new Map<string,SourceGroup>();
  const addOccurrence=(workbook:ParsedWorkbook,sheet:ParsedSheet,kind:SourceKind,rows:ParsedRow[])=>{const signature=sheet.headers.map(column=>column.normalized.replace(/^[a-z]{2,5}vno$/,"vno")).join("|"),id=kind==="generic"?`generic:${signature}`:kind;let group=groupsById.get(id);if(!group){group={id,label:groupLabel(kind,sheet.displayName),kind,headers:sheet.headers,occurrences:[],unusedHeaders:[]};groupsById.set(id,group);}group.occurrences.push({fileIndex:workbook.fileIndex,fileName:workbook.name,sheetName:sheet.displayName,rows,headers:sheet.headers});};
  for(const workbook of sources){const recognized=workbook.sheets.filter(sheet=>sourceKind(sheet.displayName)!=="generic");for(const sheet of workbook.sheets){
    const kind=sourceKind(sheet.displayName);
    if(gstProfile&&kind==="generic"){if(recognized.length)continue;for(const inferred of inferredBranchRows(sheet))addOccurrence(workbook,sheet,inferred.kind,inferred.rows);continue;}
    if(!gstProfile&&!targets.some(target=>compatibility(target.sheet,sheet)>=.35))continue;
    addOccurrence(workbook,sheet,kind,sheet.rows);
  }}
  const groups=[...groupsById.values()];
  const mappings:MappingEntry[]=[];
  for(const target of targets){
    const relevant=groups.filter(group=>target.kind==="b2b"?["b2b-spares","b2b-labour","tractor-sale"].includes(group.kind):target.kind==="b2c-hsn"?["b2c-spares","b2c-labour","tractor-sale"].includes(group.kind):group.occurrences.some(item=>compatibility(target.sheet,{...target.sheet,headers:item.headers})>=.35));
    for(const group of relevant){
      const used=new Set<string>();
      for(const targetColumn of target.sheet.headers){
        const role=roleFor(targetColumn.name),selected=suggestedSelection(role,group),derived=selected.startsWith("$derived:"),confidence=selected?(derived?100:role==="other"?70:94):0;if(selected&&!derived)used.add(selected);
        mappings.push({id:`${target.id}|${group.id}|${targetColumn.id}`,targetId:target.id,targetName:target.name,targetColumnId:targetColumn.id,targetColumn:targetColumn.name,targetIndex:targetColumn.index,groupId:group.id,groupLabel:group.label,selected,confidence,reviewed:confidence>=85,included:true,role});
      }
      group.unusedHeaders=group.headers.filter(column=>!used.has(column.id)).map(column=>column.label);
    }
  }
  return {template,sources,targets,groups,mappings,gstProfile};
}

export function mappingChoices(group:SourceGroup,role:SemanticRole){
  const derived=role==="invoiceValue"?[DERIVED[0],DERIVED[3]]:role==="rate"?[DERIVED[1],DERIVED[3]]:role==="quantity"?[DERIVED[2],DERIVED[3]]:[DERIVED[3]];
  return [...derived,...group.headers.map(column=>({id:column.id,label:column.label}))];
}
export function unresolvedMappings(mappings:MappingEntry[]){return mappings.filter(mapping=>mapping.included&&(!mapping.selected||!mapping.reviewed));}
const GSTIN_CHARS="0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export function gstinCheckDigit(value:unknown){
  const gstin=clean(value).toUpperCase().replace(/\s+/g,"");if(gstin.length<14||![...gstin.slice(0,14)].every(char=>GSTIN_CHARS.includes(char)))return "";
  let factor=2,sum=0;for(let index=13;index>=0;index--){const product=GSTIN_CHARS.indexOf(gstin[index])*factor;factor=factor===2?1:2;sum+=Math.floor(product/36)+(product%36);}
  return GSTIN_CHARS[(36-(sum%36))%36];
}
export function gstinValidationStatus(value:unknown){const gstin=clean(value).toUpperCase().replace(/\s+/g,"");if(!gstin)return "MISSING";if(!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin))return "INVALID FORMAT";return gstinCheckDigit(gstin)===gstin.at(-1)?"VALID":"INVALID CHECKSUM";}
export function isValidGstin(value:unknown){return gstinValidationStatus(value)==="VALID";}
function numberValue(value:unknown){if(typeof value==="number")return Number.isFinite(value)?value:0;const parsed=Number(clean(value).replace(/,/g,"").replace(/[^0-9.+-]/g,""));return Number.isFinite(parsed)?parsed:0;}
function rounded(value:number,precision=2){const factor=10**precision;return Math.round((value+Number.EPSILON)*factor)/factor;}
function inferRate(group:SourceGroup,row:ParsedRow){
  const explicit=group.headers.find(column=>column.normalized.includes("gstrate")||column.normalized.includes("rateoftax"));if(explicit){const value=numberValue(row.cells[explicit.index]);if(value)return value<=1?value*100:value;}
  for(const column of group.headers){const match=column.name.match(/(?:CGST|SGST|IGST)[^0-9]*([0-9.]+)/i);if(match){const rate=Number(match[1]);if(Number.isFinite(rate))return /cgst|sgst/i.test(column.name)?rate*2:rate;}}
  return group.kind==="tractor-sale"?5:0;
}
function normalizeMapped(role:SemanticRole,value:WorkbookScalar,group:SourceGroup,row:ParsedRow):WorkbookScalar{
  if(role==="gstin")return clean(value).toUpperCase().replace(/\s+/g,"");
  if(role==="receiver"||role==="invoice")return clean(value);
  if(role==="hsn")return clean(value).replace(/\.0+$/,"");
  if(role==="date")return typeof value==="number"?value:clean(value);
  if(["invoiceValue","rate","taxable","quantity","igst","cgst","sgst","cess","roundOff","unitRate","discount","lineTotal"].includes(role))return role==="rate"?(numberValue(value)||inferRate(group,row)):rounded(numberValue(value),role==="quantity"?3:2);
  return typeof value==="string"?clean(value):value;
}
function mappedValue(mapping:MappingEntry,group:SourceGroup,row:ParsedRow):WorkbookScalar{
  if(mapping.selected==="$derived:blank")return null;if(mapping.selected==="$derived:one")return 1;if(mapping.selected==="$derived:tax-rate")return inferRate(group,row);
  if(mapping.selected==="$derived:line-total")return null;
  const index=Number(mapping.selected);return Number.isInteger(index)?normalizeMapped(mapping.role,row.cells[index]??null,group,row):null;
}
function formulaForRole(role:SemanticRole,rowNumber:number,target:TargetSheet,options:FormulaOptions){
  const byRole=new Map(target.sheet.headers.map(column=>[roleFor(column.name),column.index]));
  if(role==="invoiceValue"&&options["invoice-value"]){const roles:SemanticRole[]=["taxable","igst","cgst","sgst",...(options["cess-round-off"]?["cess","roundOff"] as SemanticRole[]:[])],refs=roles.map(roleName=>byRole.get(roleName)).filter((value):value is number=>value!==undefined).map(index=>`${columnLetters(index)}${rowNumber}`);return refs.length>=2?`=ROUND(${refs.join("+")},2)`:"";}
  if(role==="lineTotal"&&options["quantity-net"]){const quantity=byRole.get("quantity"),unitRate=byRole.get("unitRate"),discount=byRole.get("discount");if(quantity!==undefined&&unitRate!==undefined)return `=ROUND(${columnLetters(quantity)}${rowNumber}*${columnLetters(unitRate)}${rowNumber}${discount===undefined?"":`-${columnLetters(discount)}${rowNumber}`},2)`;}
  return "";
}
function outputCells(values:WorkbookScalar[],target:TargetSheet,rowNumber:number,options:FormulaOptions){return target.sheet.headers.map(column=>{const role=roleFor(column.name),formula=formulaForRole(role,rowNumber,target,options);return formula?{formula}:{value:values[column.index]??null};});}
function valueByRole(target:TargetSheet,values:WorkbookScalar[],role:SemanticRole){const column=target.sheet.headers.find(item=>roleFor(item.name)===role);return column?values[column.index]:null;}
function sumRoles(target:TargetSheet,values:WorkbookScalar[],roles:SemanticRole[]){return rounded(roles.reduce((sum,role)=>sum+numberValue(valueByRole(target,values,role)),0));}
function duplicateIdentity(target:TargetSheet,values:WorkbookScalar[]){
  const invoice=clean(valueByRole(target,values,"invoice")),hsn=clean(valueByRole(target,values,"hsn")),gstin=clean(valueByRole(target,values,"gstin")),date=clean(valueByRole(target,values,"date"));
  return [gstin,invoice,date,hsn].join("|");
}

export function processAuditMappings(analysis:MappingAnalysis,mappings:MappingEntry[]=analysis.mappings,requestedOptions:FormulaOptions=DEFAULT_FORMULA_OPTIONS):ProcessedWorkbook{
  const pending=unresolvedMappings(mappings);if(pending.length)throw new Error(`${pending.length} mapping${pending.length===1?"":"s"} still require review`);
  const formulaOptions={...DEFAULT_FORMULA_OPTIONS,...requestedOptions},groups=new Map(analysis.groups.map(group=>[group.id,group])),issues:MappingIssue[]=[],targets:ProcessedTarget[]=[],duplicateSummaries:DuplicateSummary[]=[],excludedRows=0;let sourceRows=0,outputRows=0,reviewRows=0;
  for(const target of analysis.targets){
    const targetMappings=mappings.filter(mapping=>mapping.targetId===target.id&&mapping.included),groupIds=[...new Set(targetMappings.map(mapping=>mapping.groupId))];let skippedRows=0,includedSourceRows=0,targetReviewRows=0,sourceTaxable=0,sourceGst=0;
    const records:{fileIndex:number;order:number;values:WorkbookScalar[];fileName:string;sheetName:string;rowNumber:number;group:SourceGroup}[]=[];let order=0;
    for(const groupId of groupIds){const group=groups.get(groupId);if(!group)continue;const groupMappings=targetMappings.filter(mapping=>mapping.groupId===groupId);
      for(const occurrence of [...group.occurrences].sort((a,b)=>a.fileIndex-b.fileIndex))for(const row of occurrence.rows){sourceRows++;const values:WorkbookScalar[]=[];for(const mapping of groupMappings)values[mapping.targetIndex]=mappedValue(mapping,group,row);
        const byRole=new Map(target.sheet.headers.map(column=>[roleFor(column.name),values[column.index]])),invoice=clean(byRole.get("invoice")),hsn=clean(byRole.get("hsn")),taxable=numberValue(byRole.get("taxable")),total=numberValue(byRole.get("invoiceValue"));
        const validGeneric=values.filter(value=>clean(value)).length>=2;
        if(target.kind!=="generic"&&(!hsn||(!taxable&&!total)||(target.kind==="b2b"&&!invoice))){skippedRows++;continue;}
        if(target.kind==="generic"&&!validGeneric){skippedRows++;continue;}
        if(group.kind==="tractor-sale"){const sourceGstin=group.headers.find(column=>roleFor(column.name)==="gstin"),b2b=isValidGstin(sourceGstin?row.cells[sourceGstin.index]:null);if((target.kind==="b2b"&&!b2b)||(target.kind==="b2c-hsn"&&b2b)){skippedRows++;continue;}}
        if(target.kind==="b2b"&&group.kind!=="tractor-sale"&&!isValidGstin(byRole.get("gstin"))){const gstin=clean(byRole.get("gstin")),status=gstinValidationStatus(gstin);reviewRows++;targetReviewRows++;if(issues.length<160)issues.push({kind:"review",message:`B2B row retained; GSTIN ${status.toLowerCase()}`,targetName:target.name,classification:"B2B",gstin,gstinStatus:status,fileName:occurrence.fileName,sheetName:occurrence.sheetName,rowNumber:row.rowNumber});}
        includedSourceRows++;sourceTaxable+=numberValue(byRole.get("taxable"));sourceGst+=sumRoles(target,values,["igst","cgst","sgst"]);records.push({fileIndex:occurrence.fileIndex,order:order++,values,fileName:occurrence.fileName,sheetName:occurrence.sheetName,rowNumber:row.rowNumber,group});
      }
    }
    records.sort((a,b)=>a.fileIndex-b.fileIndex||a.order-b.order);
    let rows:OutputCell[][]=[],outputValues:WorkbookScalar[][]=[];
    if(target.kind==="b2b"){
      const aggregate=new Map<string,{values:WorkbookScalar[];order:number;baseKey:string;sourceCount:number;invoiceValues:Set<number>}>();
      for(const record of records){const roleValue=(role:SemanticRole)=>{const column=target.sheet.headers.find(item=>roleFor(item.name)===role);return column?record.values[column.index]:null;};
        const baseKey=duplicateIdentity(target,record.values),rate=numberValue(roleValue("rate")),key=formulaOptions["duplicate-checks"]?`${baseKey}|${rate}`:`${record.fileIndex}|${record.order}`,invoiceValue=numberValue(roleValue("invoiceValue"));let item=aggregate.get(key);
        if(!item){item={values:[...record.values],order:record.order,baseKey,sourceCount:1,invoiceValues:new Set(invoiceValue?[invoiceValue]:[])};aggregate.set(key,item);}else{item.sourceCount++;if(invoiceValue)item.invoiceValues.add(invoiceValue);for(const role of ["quantity","taxable","igst","cgst","sgst","cess","roundOff","discount","lineTotal"] as SemanticRole[]){const column=target.sheet.headers.find(entry=>roleFor(entry.name)===role);if(column)item.values[column.index]=rounded(numberValue(item.values[column.index])+numberValue(record.values[column.index]),role==="quantity"?3:2);}}
      }
      const items=[...aggregate.values()].sort((a,b)=>a.order-b.order);outputValues=items.map(item=>item.values);rows=outputValues.map((values,index)=>outputCells(values,target,target.sheet.headerRow+1+index,formulaOptions));
      if(formulaOptions["duplicate-checks"]){const bases=new Map<string,typeof items>();for(const item of items)bases.set(item.baseKey,[...(bases.get(item.baseKey)||[]),item]);for(const [baseKey,detail] of bases){const sourceCount=detail.reduce((sum,item)=>sum+item.sourceCount,0);if(sourceCount<2&&detail.length<2)continue;const first=detail[0].values,invoiceValues=new Set(detail.flatMap(item=>[...item.invoiceValues])),invoiceValue=rounded([...invoiceValues].reduce((sum,value)=>sum+value,0)),taxable=rounded(detail.reduce((sum,item)=>sum+numberValue(valueByRole(target,item.values,"taxable")),0)),igst=rounded(detail.reduce((sum,item)=>sum+numberValue(valueByRole(target,item.values,"igst")),0)),cgst=rounded(detail.reduce((sum,item)=>sum+numberValue(valueByRole(target,item.values,"cgst")),0)),sgst=rounded(detail.reduce((sum,item)=>sum+numberValue(valueByRole(target,item.values,"sgst")),0)),cess=rounded(detail.reduce((sum,item)=>sum+numberValue(valueByRole(target,item.values,"cess")),0)),roundOff=rounded(detail.reduce((sum,item)=>sum+numberValue(valueByRole(target,item.values,"roundOff")),0)),netTotal=rounded(taxable+igst+cgst+sgst+cess+roundOff),invoiceVariance=invoiceValue?rounded(netTotal-invoiceValue):0,status=invoiceValue&&Math.abs(invoiceVariance)>.01?"REVIEW: INVOICE VARIANCE":"OK";duplicateSummaries.push({targetName:target.name,key:baseKey,gstin:clean(valueByRole(target,first,"gstin")),receiver:clean(valueByRole(target,first,"receiver")),invoice:clean(valueByRole(target,first,"invoice")),date:valueByRole(target,first,"date"),hsn:clean(valueByRole(target,first,"hsn")),rates:detail.map(item=>numberValue(valueByRole(target,item.values,"rate"))),sourceRows:sourceCount,detailRows:detail.length,invoiceValue,taxable,igst,cgst,sgst,cess,roundOff,netTotal,invoiceVariance,status});}}
    }else if(target.kind==="b2c-hsn"){
      const aggregate=new Map<string,{values:WorkbookScalar[];order:number}>();
      for(const record of records){const roleValue=(role:SemanticRole)=>{const column=target.sheet.headers.find(item=>roleFor(item.name)===role);return column?record.values[column.index]:null;};const key=[clean(roleValue("hsn")),numberValue(roleValue("rate"))].join("|");let item=aggregate.get(key);
        if(!item){item={values:[...record.values],order:record.order};aggregate.set(key,item);}else for(const role of ["quantity","invoiceValue","taxable","igst","cgst","sgst"] as SemanticRole[]){const column=target.sheet.headers.find(entry=>roleFor(entry.name)===role);if(column)item.values[column.index]=rounded(numberValue(item.values[column.index])+numberValue(record.values[column.index]),role==="quantity"?3:2);}
      }
      outputValues=[...aggregate.values()].sort((a,b)=>a.order-b.order).map(item=>item.values);rows=outputValues.map((values,index)=>outputCells(values,target,target.sheet.headerRow+1+index,formulaOptions));
    }else{outputValues=records.map(record=>record.values);rows=outputValues.map((values,index)=>outputCells(values,target,target.sheet.headerRow+1+index,formulaOptions));}
    const outputTaxable=rounded(outputValues.reduce((sum,values)=>sum+numberValue(valueByRole(target,values,"taxable")),0)),outputGst=rounded(outputValues.reduce((sum,values)=>sum+sumRoles(target,values,["igst","cgst","sgst"]),0));
    outputRows+=rows.length;targets.push({target,rows,values:outputValues,sourceRows:includedSourceRows,skippedRows,reviewRows:targetReviewRows,sourceTaxable:rounded(sourceTaxable),sourceGst:rounded(sourceGst),outputTaxable,outputGst});
  }
  if(reviewRows)issues.unshift({kind:"review",message:`${reviewRows} declared B2B row${reviewRows===1?" was":"s were"} retained with a GSTIN review flag.`});
  const supportSheetCount=5+Number(formulaOptions["hsn-rate-lookup"])+Number(formulaOptions["customer-gstin-lookup"])+Number(Object.values(formulaOptions).some(Boolean))+Number(formulaOptions["duplicate-checks"])+Number(reviewRows>0);
  return {targets,issues,duplicateSummaries,sourceRows,outputRows,excludedRows,reviewRows,supportSheetCount,formulaOptions};
}

function cellXml(cell:OutputCell,column:number,row:number,style:number){const ref=`${columnLetters(column)}${row}`,styleAttr=style?` s="${style}"`:"";if(cell.formula)return `<c r="${ref}"${styleAttr}><f>${esc(cell.formula.replace(/^=/,""))}</f><v></v></c>`;const value=cell.value;if(value===null||value===undefined||value==="")return `<c r="${ref}"${styleAttr}/>`;if(typeof value==="number")return `<c r="${ref}"${styleAttr}><v>${Number.isFinite(value)?value:0}</v></c>`;if(typeof value==="boolean")return `<c r="${ref}"${styleAttr} t="b"><v>${value?1:0}</v></c>`;return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;}
function dataRowsXml(target:TargetSheet,rows:OutputCell[][]){return rows.map((cells,index)=>{const row=target.sheet.headerRow+1+index;return `<row r="${row}" spans="1:${target.sheet.headers.length}">${cells.map((cell,column)=>cellXml(cell,column,row,target.sheet.dataStyles[column]??target.sheet.dataStyles[0]??0)).join("")}</row>`;}).join("");}
function replaceSheet(target:TargetSheet,rows:OutputCell[][]){
  let xml=target.sheet.sourceXml;const lastRow=Math.max(target.sheet.headerRow,target.sheet.headerRow+rows.length),lastColumn=columnLetters(Math.max(0,target.sheet.headers.length-1));
  xml=xml.replace(/<dimension\b[^>]*\/>/,`<dimension ref="A1:${lastColumn}${lastRow}"/>`);
  const views=`<sheetViews><sheetView workbookViewId="0"><pane ySplit="${target.sheet.headerRow}" topLeftCell="A${target.sheet.headerRow+1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${target.sheet.headerRow+1}" sqref="A${target.sheet.headerRow+1}"/></sheetView></sheetViews>`;
  xml=/<sheetViews\b/.test(xml)?xml.replace(/<sheetViews\b[\s\S]*?<\/sheetViews>/,views):xml.replace(/<dimension\b[^>]*\/>/,match=>match+views);
  xml=xml.replace(/<sheetData\b[^>]*>[\s\S]*?<\/sheetData>/,`<sheetData>${target.sheet.prefixRowsXml}${dataRowsXml(target,rows)}</sheetData>`).replace(/<autoFilter\b[^>]*(?:\/>|>[\s\S]*?<\/autoFilter>)/g,"");
  const filter=`<autoFilter ref="A${target.sheet.headerRow}:${lastColumn}${lastRow}"/>`;xml=xml.replace(/<\/sheetData>/,`</sheetData>${filter}`);
  return xml;
}
function simpleSheetXml(headers:string[],rows:OutputCell[][],headerStyle:number,bodyStyle:number,widths:number[]=[]){
  const lastColumn=columnLetters(Math.max(0,headers.length-1)),lastRow=Math.max(1,rows.length+1),header=`<row r="1" spans="1:${headers.length}">${headers.map((value,index)=>cellXml({value},index,1,headerStyle)).join("")}</row>`,body=rows.map((cells,index)=>`<row r="${index+2}" spans="1:${headers.length}">${cells.map((cell,column)=>cellXml(cell,column,index+2,bodyStyle)).join("")}</row>`).join("");
  const cols=headers.map((header,index)=>`<col min="${index+1}" max="${index+1}" width="${widths[index]||Math.min(42,Math.max(12,header.length+4))}" customWidth="1"/>`).join("");
  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastColumn}${lastRow}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/><cols>${cols}</cols><sheetData>${header}${body}</sheetData><autoFilter ref="A1:${lastColumn}${lastRow}"/><pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}
function addSheet(files:Record<string,Uint8Array>,state:{workbookXml:string;relsXml:string;contentTypes:string;sheetNumber:number;sheetId:number;relNumber:number;names:Set<string>},requestedName:string,xml:string){
  let name=requestedName.slice(0,31),counter=2;while(state.names.has(name.toLowerCase()))name=`${requestedName.slice(0,27)} ${counter++}`.slice(0,31);state.names.add(name.toLowerCase());
  const path=`xl/worksheets/sheet${state.sheetNumber++}.xml`,relId=`rId${state.relNumber++}`;files[path]=strToU8(xml);
  state.workbookXml=state.workbookXml.replace(/<\/sheets>/,`<sheet name="${esc(name)}" sheetId="${state.sheetId++}" r:id="${relId}"/></sheets>`);
  state.relsXml=state.relsXml.replace(/<\/Relationships>/,`<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/${path.split("/").at(-1)}"/></Relationships>`);
  state.contentTypes=state.contentTypes.replace(/<\/Types>/,`<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`);
  return name;
}

export function buildAuditWorkbook(templateBytes:Uint8Array,analysis:MappingAnalysis,mappings:MappingEntry[]=analysis.mappings,formulaOptions:FormulaOptions=DEFAULT_FORMULA_OPTIONS){
  const processed=processAuditMappings(analysis,mappings,formulaOptions),files=unzipSync(templateBytes);for(const output of processed.targets)files[output.target.sheet.path]=strToU8(replaceSheet(output.target,output.rows));
  let workbookXml=bytesText(files,"xl/workbook.xml");const relsXml=bytesText(files,"xl/_rels/workbook.xml.rels"),contentTypes=bytesText(files,"[Content_Types].xml");
  workbookXml=workbookXml.replace(/<definedNames\b[\s\S]*?<\/definedNames>/g,"");for(const target of analysis.targets){const id=target.sheet.id.split(":").at(-1);workbookXml=workbookXml.replace(new RegExp(`<sheet\\b([^>]*r:id="${id}"[^>]*)/>`),match=>match.replace(/name="[^"]*"/,`name="${esc(target.name)}"`));}
  workbookXml=/<calcPr\b/.test(workbookXml)?workbookXml.replace(/<calcPr\b[^>]*\/>/,"<calcPr calcMode=\"auto\" fullCalcOnLoad=\"1\" forceFullCalc=\"1\"/>"):workbookXml.replace(/<\/workbook>/,"<calcPr calcMode=\"auto\" fullCalcOnLoad=\"1\" forceFullCalc=\"1\"/></workbook>");
  const existingSheetNumbers=Object.keys(files).map(path=>Number(path.match(/^xl\/worksheets\/sheet(\d+)\.xml$/)?.[1]||0)),existingRelNumbers=[...relsXml.matchAll(/Id="rId(\d+)"/g)].map(match=>Number(match[1])),existingSheetIds=[...workbookXml.matchAll(/sheetId="(\d+)"/g)].map(match=>Number(match[1]));
  const names=new Set([...workbookXml.matchAll(/<sheet\b[^>]*name="([^"]*)"/g)].map(match=>decodeXml(match[1]).trim().toLowerCase()));
  const state={workbookXml,relsXml,contentTypes,sheetNumber:Math.max(0,...existingSheetNumbers)+1,sheetId:Math.max(0,...existingSheetIds)+1,relNumber:Math.max(0,...existingRelNumbers)+1,names};
  const headerStyle=analysis.targets[0]?.sheet.headerStyles[0]??1,bodyStyle=analysis.targets[0]?.sheet.dataStyles[0]??0;
  const included=mappings.filter(mapping=>mapping.included),lookupRows=included.map(mapping=>{const group=analysis.groups.find(item=>item.id===mapping.groupId),source=mapping.selected.startsWith("$derived:")?mapping.selected:(group?.headers.find(column=>column.id===mapping.selected)?.label||"Unmapped");return [{value:`${mapping.groupLabel} | ${source}`},{value:mapping.targetColumn}] as OutputCell[];});
  const lookupCount=Math.max(2,lookupRows.length+1),mappingRows=included.map((mapping,index)=>{const group=analysis.groups.find(item=>item.id===mapping.groupId),source=mapping.selected.startsWith("$derived:")?mapping.selected:(group?.headers.find(column=>column.id===mapping.selected)?.label||"Unmapped"),key=`${mapping.groupLabel} | ${source}`;return [{value:mapping.targetName},{value:mapping.targetColumn},{value:mapping.groupLabel},{value:source},{value:key},{value:mapping.confidence},{formula:`=IFERROR(IF(VLOOKUP(E${index+2},'Header Lookup'!$A$2:$B$${lookupCount},2,FALSE)=B${index+2},\"MATCHED\",\"REVIEW\"),\"REVIEW\")`}];});
  addSheet(files,state,"Mapping Audit",simpleSheetXml(["Target Sheet","Target Column","Source Group","Source Header","Lookup Key","Match Confidence","Review Status"],mappingRows,headerStyle,bodyStyle,[20,28,22,30,48,18,16]));
  addSheet(files,state,"Header Lookup",simpleSheetXml(["Lookup Key","Approved Target"],lookupRows,headerStyle,bodyStyle,[52,30]));

  const hsnMasterMap=new Map<string,{rates:Set<number>;rows:number}>(),customerMasterMap=new Map<string,{names:Set<string>;rows:number}>();
  for(const output of processed.targets)for(const values of output.values){const hsn=clean(valueByRole(output.target,values,"hsn")),rate=numberValue(valueByRole(output.target,values,"rate")),gstin=clean(valueByRole(output.target,values,"gstin")).toUpperCase(),receiver=clean(valueByRole(output.target,values,"receiver"));if(hsn){const item=hsnMasterMap.get(hsn)||{rates:new Set<number>(),rows:0};if(rate)item.rates.add(rate);item.rows++;hsnMasterMap.set(hsn,item);}if(gstin){const item=customerMasterMap.get(gstin)||{names:new Set<string>(),rows:0};if(receiver)item.names.add(receiver);item.rows++;customerMasterMap.set(gstin,item);}}
  const hsnMasterRows:OutputCell[][]=[...hsnMasterMap].sort((a,b)=>a[0].localeCompare(b[0],undefined,{numeric:true})).map(([hsn,item])=>{const rates=[...item.rates].sort((a,b)=>a-b);return [{value:hsn},{value:rates[0]||0},{value:rates.join(", ")},{value:rates.length>1?"REVIEW: MULTIPLE RATES":"OK"},{value:item.rows}];});
  const customerMasterRows:OutputCell[][]=[...customerMasterMap].sort((a,b)=>a[0].localeCompare(b[0])).map(([gstin,item])=>{const customerNames=[...item.names];return [{value:gstin},{value:customerNames[0]||""},{value:customerNames.join(" | ")},{value:customerNames.length>1?"REVIEW: MULTIPLE NAMES":gstinValidationStatus(gstin)},{value:item.rows}];});
  const hsnMasterName=processed.formulaOptions["hsn-rate-lookup"]?addSheet(files,state,"HSN Rate Master",simpleSheetXml(["HSN","Approved GST Rate","Observed GST Rates","Master Status","Output Rows"],hsnMasterRows,headerStyle,bodyStyle,[18,20,28,25,16])):"";
  const customerMasterName=processed.formulaOptions["customer-gstin-lookup"]?addSheet(files,state,"Customer Master",simpleSheetXml(["GSTIN","Approved Customer Name","Observed Customer Names","GSTIN / Master Status","Output Rows"],customerMasterRows,headerStyle,bodyStyle,[22,32,48,28,16])):"";

  if(Object.values(processed.formulaOptions).some(Boolean)){
    const formulaRowCount=Math.max(2,processed.targets.reduce((sum,output)=>sum+output.rows.length,0)+1),hsnLast=Math.max(2,hsnMasterRows.length+1),customerLast=Math.max(2,customerMasterRows.length+1),formulaRows:OutputCell[][]=[];
    for(const output of processed.targets)for(let index=0;index<output.rows.length;index++){const row=formulaRows.length+2,dataRow=output.target.sheet.headerRow+1+index,sheet=output.target.name.replace(/'/g,"''"),values=output.values[index],link=(role:SemanticRole,numeric=false):OutputCell=>{const column=output.target.sheet.headers.find(item=>roleFor(item.name)===role);return column?{formula:`='${sheet}'!${columnLetters(column.index)}${dataRow}`}:{value:numeric?0:""};},gstin=clean(valueByRole(output.target,values,"gstin"));
      formulaRows.push([
        {value:output.target.name},{value:dataRow},link("gstin"),link("receiver"),link("invoice"),link("date"),link("hsn"),link("rate",true),link("taxable",true),link("igst",true),link("cgst",true),link("sgst",true),link("cess",true),link("roundOff",true),link("invoiceValue",true),link("quantity",true),link("unitRate",true),link("discount",true),
        processed.formulaOptions["hsn-rate-lookup"]&&hsnMasterName?{formula:`=IFERROR(VLOOKUP(G${row},'${hsnMasterName.replace(/'/g,"''")}'!$A$2:$E$${hsnLast},2,FALSE),\"\")`}:{value:"DISABLED"},
        processed.formulaOptions["hsn-rate-lookup"]?{formula:`=IF(OR(G${row}=\"\",S${row}=\"\"),\"REVIEW\",IF(ABS(H${row}-S${row})<=0.001,\"OK\",\"REVIEW\"))`}:{value:"DISABLED"},
        processed.formulaOptions["customer-gstin-lookup"]&&customerMasterName?{formula:`=IFERROR(VLOOKUP(C${row},'${customerMasterName.replace(/'/g,"''")}'!$A$2:$E$${customerLast},2,FALSE),\"\")`}:{value:"DISABLED"},
        processed.formulaOptions["customer-gstin-lookup"]?{formula:`=IF(OR(C${row}=\"\",U${row}=\"\"),\"REVIEW\",IF(D${row}=U${row},\"OK\",\"REVIEW\"))`}:{value:"DISABLED"},
        processed.formulaOptions["gst-calculation"]?{formula:`=IF(J${row}>0,ROUND(I${row}*H${row}/100,2),0)`}:{value:0},processed.formulaOptions["gst-calculation"]?{formula:`=IF(OR(K${row}>0,L${row}>0),ROUND(I${row}*H${row}/200,2),0)`}:{value:0},processed.formulaOptions["gst-calculation"]?{formula:`=IF(OR(K${row}>0,L${row}>0),ROUND(I${row}*H${row}/200,2),0)`}:{value:0},{formula:`=ROUND(SUM(J${row}:L${row}),2)`},processed.formulaOptions["gst-calculation"]?{formula:`=ROUND(Z${row}-SUM(W${row}:Y${row}),2)`}:{value:0},
        processed.formulaOptions["invoice-value"]?{formula:`=ROUND(I${row}+Z${row}${processed.formulaOptions["cess-round-off"]?`+M${row}+N${row}`:""},2)`}:{value:"DISABLED"},processed.formulaOptions["invoice-value"]?{formula:`=IF(ISNUMBER(O${row}),ROUND(O${row}-AB${row},2),\"\")`}:{value:"DISABLED"},{value:gstinCheckDigit(gstin)},
        processed.formulaOptions["gstin-validation"]?{formula:`=IF(C${row}=\"\",\"MISSING\",IF(AND(LEN(C${row})=15,MID(C${row},14,1)=\"Z\",RIGHT(C${row},1)=AD${row}),\"VALID\",\"REVIEW\"))`}:{value:"DISABLED"},processed.formulaOptions.classification?{formula:`=IF(ISNUMBER(SEARCH(\"B2B\",A${row})),\"B2B\",IF(AE${row}=\"VALID\",\"B2B\",\"B2C\"))`}:{value:"DISABLED"},processed.formulaOptions["quantity-net"]?{formula:`=IF(OR(P${row}=0,Q${row}=0),\"\",ROUND(P${row}*Q${row}-R${row},2))`}:{value:"DISABLED"},
        processed.formulaOptions["duplicate-checks"]?{formula:`=C${row}&\"|\"&E${row}&\"|\"&F${row}&\"|\"&G${row}`}:{value:"DISABLED"},processed.formulaOptions["duplicate-checks"]?{formula:`=COUNTIF($AH$2:$AH$${formulaRowCount},AH${row})`}:{value:0},processed.formulaOptions["duplicate-checks"]?{formula:`=IF(AI${row}>1,\"CONSOLIDATED\",\"UNIQUE\")`}:{value:"DISABLED"},
      ]);
    }
    addSheet(files,state,"Formula Checks",simpleSheetXml(["Output Sheet","Output Row","GSTIN","Customer","Invoice Number","Invoice Date","HSN","GST Rate","Taxable Value","IGST","CGST","SGST","Cess","Round-off","Invoice Value","Quantity","Unit Rate","Discount","HSN Master Rate","HSN Rate Status","Master Customer","Customer Status","Expected IGST","Expected CGST","Expected SGST","Actual GST","GST Variance","Expected Invoice Value","Invoice Variance","Expected Checksum","GSTIN Validation","B2B / B2C","Quantity x Rate - Discount","Duplicate Key","Duplicate Count","Duplicate Status"],formulaRows,headerStyle,bodyStyle,[20,12,22,28,20,16,16,14,18,16,16,16,14,14,18,14,16,16,18,18,28,18,16,16,16,16,16,22,18,18,18,15,24,48,16,18]));
  }

  if(processed.formulaOptions["duplicate-checks"]){const duplicateRows:OutputCell[][]=processed.duplicateSummaries.map((item,index)=>{const row=index+2;return [{value:item.targetName},{value:item.key},{value:item.gstin},{value:item.receiver},{value:item.invoice},{value:item.date},{value:item.hsn},{value:[...new Set(item.rates)].sort((a,b)=>a-b).map(rate=>`${rate}%`).join(", ")},{value:item.sourceRows},{value:item.detailRows},{value:item.invoiceValue},{value:item.taxable},{value:item.igst},{value:item.cgst},{value:item.sgst},{value:item.cess},{value:item.roundOff},{formula:`=ROUND(SUM(L${row}:Q${row}),2)`},{formula:`=IF(K${row}=0,0,ROUND(R${row}-K${row},2))`},{value:item.status},{formula:`=IF(T${row}<>\"OK\",T${row},IF(ABS(S${row})<=0.01,\"OK\",\"REVIEW\"))`},{value:"NON-POSTING AUDIT SUMMARY"}];});addSheet(files,state,"Duplicate Summary",simpleSheetXml(["Target Sheet","Duplicate Key","GSTIN","Customer","Invoice Number","Invoice Date","HSN","GST Rate Groups","Source Rows","Consolidated Detail Rows","Retained Invoice Value","Taxable Value","IGST","CGST","SGST","Cess","Round-off","Calculated Net Total","Invoice Variance","Source Status","Formula Status","Posting Treatment"],duplicateRows,headerStyle,bodyStyle,[20,48,22,28,20,16,16,24,14,24,22,18,16,16,16,14,14,22,18,30,18,28]));}

  let reviewSheetName="";if(processed.reviewRows){const reviewRows=processed.issues.filter(issue=>issue.gstinStatus).map(issue=>[{value:issue.targetName||""},{value:issue.classification||""},{value:issue.gstin||""},{value:issue.gstinStatus||""},{value:issue.message},{value:"YES"},{value:issue.fileName||""},{value:issue.sheetName||""},{value:issue.rowNumber||null}]);reviewSheetName=addSheet(files,state,"Data Review",simpleSheetXml(["Target Sheet","Classification","GSTIN","GSTIN Status","Issue Reason","Review Required","Source File","Worksheet","Source Row"],reviewRows,headerStyle,bodyStyle,[20,16,22,20,42,18,34,28,14]));}

  const checkRows:OutputCell[][]=processed.targets.map((output,index)=>{const row=index+2,sheet=output.target.name.replace(/'/g,"''"),last=Math.max(output.target.sheet.headerRow+1,output.target.sheet.headerRow+output.rows.length),roles=new Map(output.target.sheet.headers.map(column=>[roleFor(column.name),column.index])),countColumn=columnLetters(output.target.sheet.headers[0]?.index||0),taxable=roles.get("taxable"),taxes=[roles.get("igst"),roles.get("cgst"),roles.get("sgst")].filter((value):value is number=>value!==undefined),reviewLast=Math.max(2,processed.reviewRows+1),reconcile=processed.formulaOptions.reconciliation;return [{value:output.target.name},{value:output.sourceRows},{value:output.rows.length},{formula:`=COUNTA('${sheet}'!$${countColumn}$${output.target.sheet.headerRow+1}:$${countColumn}$${last})`},{formula:`=D${row}-C${row}`},reconcile?{value:output.sourceTaxable}:{value:"DISABLED"},reconcile?{formula:taxable===undefined?"=0":`=ROUND(SUM('${sheet}'!$${columnLetters(taxable)}$${output.target.sheet.headerRow+1}:$${columnLetters(taxable)}$${last}),2)`}:{value:"DISABLED"},reconcile?{formula:`=ROUND(G${row}-F${row},2)`}:{value:"DISABLED"},reconcile?{value:output.sourceGst}:{value:"DISABLED"},reconcile?{formula:taxes.length?`=ROUND(${taxes.map(column=>`SUM('${sheet}'!$${columnLetters(column)}$${output.target.sheet.headerRow+1}:$${columnLetters(column)}$${last})`).join("+")},2)`:"=0"}:{value:"DISABLED"},reconcile?{formula:`=ROUND(J${row}-I${row},2)`}:{value:"DISABLED"},reviewSheetName?{formula:`=COUNTIF('${reviewSheetName.replace(/'/g,"''")}'!$A$2:$A$${reviewLast},A${row})`}:{value:0},{formula:reconcile?`=IF(OR(E${row}<>0,ABS(H${row})>0.01,ABS(K${row})>0.01,L${row}>0),\"REVIEW\",\"OK\")`:`=IF(OR(E${row}<>0,L${row}>0),\"REVIEW\",\"OK\")`}];});
  addSheet(files,state,"Audit Checks",simpleSheetXml(["Output Sheet","Accepted Source Rows","Expected Detail Rows","Actual Detail Rows","Row Difference","Source Taxable Value","Output Taxable Value","Taxable Variance","Source GST","Output GST","GST Variance","Review Rows","Status"],checkRows,headerStyle,bodyStyle,[22,22,22,20,16,22,22,18,18,18,18,16,16]));
  const sourceOrder=analysis.sources.map((workbook,index)=>{const usedGroups=analysis.groups.flatMap(group=>group.occurrences.filter(item=>item.fileIndex===workbook.fileIndex).map(item=>item.sheetName));const rows=analysis.groups.flatMap(group=>group.occurrences.filter(item=>item.fileIndex===workbook.fileIndex)).reduce((sum,item)=>sum+item.rows.length,0);return [{value:index+1},{value:workbook.name},{value:[...new Set(usedGroups)].join(", ")},{value:rows}];});
  addSheet(files,state,"Source Order",simpleSheetXml(["Order","Source File","Included Worksheets","Rows Scanned"],sourceOrder,headerStyle,bodyStyle,[10,34,54,16]));
  const optionRows:OutputCell[][]=FORMULA_OPTION_DEFINITIONS.map(option=>[{value:option.label},{value:processed.formulaOptions[option.id]?"YES":"NO"},{value:option.description},{value:option.id==="duplicate-checks"?"Invoice value retained once; GST-rate detail remains posting data; net total is non-posting.":option.id==="gstin-validation"?"15-character structure plus Mod-36 check digit; registration status is not queried.":"Visible formulas and lookup evidence are included when required columns exist."}]);
  addSheet(files,state,"Formula Options",simpleSheetXml(["Formula / Lookup Option","Enabled","Purpose","Audit Treatment"],optionRows,headerStyle,bodyStyle,[40,12,88,100]));
  files["xl/workbook.xml"]=strToU8(state.workbookXml);files["xl/_rels/workbook.xml.rels"]=strToU8(state.relsXml);files["[Content_Types].xml"]=strToU8(state.contentTypes);
  return {bytes:zipSync(files,{level:6}),processed};
}
