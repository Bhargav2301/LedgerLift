import { strToU8, zipSync } from "fflate";
import type { GeneralPdfTable } from "./general-pdf-extractor.ts";
import { materializeGeneralPdfSections } from "./general-formulas.ts";

const XML='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc=(value:string)=>value.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const textRun=(value:string,bold=false,color="1C2924",size=22)=>`<w:r><w:rPr>${bold?"<w:b/>":""}<w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${esc(value)}</w:t></w:r>`;
const paragraph=(value:string,style="Body",options:{bold?:boolean;color?:string;size?:number;keepNext?:boolean}={})=>`<w:p><w:pPr><w:pStyle w:val="${style}"/>${options.keepNext?"<w:keepNext/>":""}</w:pPr>${textRun(value,options.bold,options.color,options.size)}</w:p>`;

function tableXml(columns:string[],rows:string[][]){
  const width=Math.max(1,columns.length),cellWidth=Math.max(900,Math.floor(9360/width));
  const cell=(value:string,header=false)=>`<w:tc><w:tcPr><w:tcW w:w="${cellWidth}" w:type="dxa"/><w:tcMar><w:top w:w="80" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar>${header?'<w:shd w:fill="143F35"/>':""}</w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${textRun(value,header,header?"FFFFFF":"1C2924",18)}</w:p></w:tc>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="D9D4C8"/><w:left w:val="single" w:sz="4" w:color="D9D4C8"/><w:bottom w:val="single" w:sz="4" w:color="D9D4C8"/><w:right w:val="single" w:sz="4" w:color="D9D4C8"/><w:insideH w:val="single" w:sz="4" w:color="D9D4C8"/><w:insideV w:val="single" w:sz="4" w:color="D9D4C8"/></w:tblBorders></w:tblPr><w:tblGrid>${columns.map(()=>`<w:gridCol w:w="${cellWidth}"/>`).join("")}</w:tblGrid><w:tr><w:trPr><w:tblHeader/></w:trPr>${columns.map(value=>cell(value,true)).join("")}</w:tr>${rows.map(row=>`<w:tr>${Array.from({length:width},(_,index)=>cell(row[index]||"")).join("")}</w:tr>`).join("")}</w:tbl>`;
}

export function buildGeneralPdfDocx(documentName:string,tables:GeneralPdfTable[]){
  const sections=materializeGeneralPdfSections(tables);
  const body=[
    paragraph(documentName,"Title",{bold:true,color:"143F35",size:34}),
    paragraph(`Unified editable extraction · ${sections.length} section${sections.length===1?"":"s"}`,"Subtitle",{color:"627968",size:19}),
    ...sections.flatMap(section=>{
      const pages=section.sourcePages||[section.page],source=pages.length===1?`Source page ${pages[0]}`:`Source pages ${pages[0]}–${pages.at(-1)}`;
      const content=[
        paragraph(section.title,"Heading1",{bold:true,color:"143F35",size:26,keepNext:true}),
        paragraph(`${source} · ${section.cellConfidence??section.confidence}% cell confidence · ${section.structureConfidence??section.confidence}% structure confidence${section.reviewRequired?" · Review required":""}`,"Meta",{color:section.reviewRequired?"9A621A":"627968",size:18,keepNext:true}),
      ];
      if(section.fallbackReason)content.push(paragraph(`Review note: ${section.fallbackReason}`,"ReviewNote",{color:"7A4B10",size:18,keepNext:true}));
      if(section.kind==="text"){
        const text=section.text||section.rows.map(row=>row[0]||"").join("\n");
        content.push(...text.split(/\n+/).filter(Boolean).map(value=>paragraph(value)));
      }else content.push(tableXml(section.columns,section.rows));
      content.push(paragraph("","Body"));
      return content;
    }),
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1276" w:bottom="1134" w:left="1276" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`,
  ].join("");
  const document=`${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;
  const styles=`${XML}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="1C2924"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Body"><w:name w:val="Body"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Body"/><w:next w:val="Subtitle"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="100"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Body"/><w:next w:val="Body"/><w:qFormat/><w:pPr><w:spacing w:after="260"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Body"/><w:next w:val="Meta"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="260" w:after="70"/><w:outlineLvl w:val="0"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Meta"><w:name w:val="Meta"/><w:basedOn w:val="Body"/><w:next w:val="Body"/><w:pPr><w:keepNext/><w:spacing w:after="90"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="ReviewNote"><w:name w:val="Review note"/><w:basedOn w:val="Body"/><w:next w:val="Body"/><w:pPr><w:keepNext/><w:shd w:fill="FFF2D8"/><w:ind w:left="120" w:right="120"/><w:spacing w:before="40" w:after="100"/></w:pPr></w:style></w:styles>`;
  const settings=`${XML}<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:compat/></w:settings>`;
  const contentTypes=`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels=`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const documentRels=`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>`;
  const now=new Date().toISOString(),core=`${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(documentName)}</dc:title><dc:creator>LedgerLift</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`;
  const app=`${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>LedgerLift</Application></Properties>`;
  return zipSync({
    "[Content_Types].xml":strToU8(contentTypes),"_rels/.rels":strToU8(rootRels),"word/document.xml":strToU8(document),
    "word/_rels/document.xml.rels":strToU8(documentRels),"word/styles.xml":strToU8(styles),"word/settings.xml":strToU8(settings),
    "docProps/core.xml":strToU8(core),"docProps/app.xml":strToU8(app),
  },{level:6});
}
