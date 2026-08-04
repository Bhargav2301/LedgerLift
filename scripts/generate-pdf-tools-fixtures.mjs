import fs from "node:fs/promises";
import path from "node:path";
import { buildGeneralPdfDocx } from "../app/general-docx-export.ts";
import { buildGeneralPdfWorkbook } from "../app/general-excel-export.ts";
import { buildGeneralPdfDocumentWithFonts } from "../app/general-pdf-render.ts";

const outputDir=path.resolve(process.argv[2]||"/tmp/ledgerlift-pdf-tools");
const sections=[
  {
    id:"section-table",page:1,sourcePages:[1,2],kind:"table",title:"Pages 1–2 · Continuous invoice table",
    columns:["Description","Quantity","Rate","Amount"],rows:[
      ["Professional services","2","6,250.00",""],
      ["Statutory filing","1","2,500.00",""],
      ["Audit support","3","3,000.00",""],
    ],formulaColumns:[{id:"amount-formula",columnIndex:3,formula:"=[Quantity]*[Rate]"}],confidence:96,reviewRequired:false,
  },
  {
    id:"section-text",page:3,sourcePages:[3],kind:"text",title:"Page 3 · Unstructured text",
    columns:["Text"],rows:[["Payment terms: Due within 15 days.\nReference: LL-2026-0042\nPlease verify the remittance account before payment."]],
    text:"Payment terms: Due within 15 days.\nReference: LL-2026-0042\nPlease verify the remittance account before payment.",
    confidence:58,reviewRequired:true,fallbackReason:"No reliable table or repeated column pattern was detected",
  },
];
await fs.mkdir(outputDir,{recursive:true});
const fontRoot=path.resolve("node_modules/dejavu-fonts-ttf/ttf");
const [latin,latinBold]=await Promise.all([
  fs.readFile(path.join(fontRoot,"DejaVuSans.ttf")),
  fs.readFile(path.join(fontRoot,"DejaVuSans-Bold.ttf")),
].map(async promise=>{
  const value=await promise;
  return value.buffer.slice(value.byteOffset,value.byteOffset+value.byteLength);
}));
const devanagari=latin.slice(0),devanagariBold=latinBold.slice(0);
await Promise.all([
  fs.writeFile(path.join(outputDir,"unified-editable-document.xlsx"),buildGeneralPdfWorkbook("Client invoice · April 2026",sections)),
  fs.writeFile(path.join(outputDir,"unified-editable-document.docx"),buildGeneralPdfDocx("Client invoice · April 2026",sections)),
  fs.writeFile(path.join(outputDir,"unified-editable-document.pdf"),await buildGeneralPdfDocumentWithFonts("Client invoice · April 2026",sections,{latin,latinBold,devanagari,devanagariBold})),
]);
console.log(outputDir);
