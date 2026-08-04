import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PDFFont, PDFPage, rgb } from "pdf-lib";
import type { GeneralPdfTable } from "./general-pdf-extractor.ts";
import { materializeGeneralPdfSections } from "./general-formulas.ts";

export type GeneralPdfFontAssets={latin:ArrayBuffer;latinBold:ArrayBuffer;devanagari:ArrayBuffer;devanagariBold:ArrayBuffer};
type FontSet={latin:PDFFont;latinBold:PDFFont;devanagari:PDFFont;devanagariBold:PDFFont};
export type GeneralPdfPageLayout={pageOrder?:number[];landscapePages?:number[]};
type LayoutState={pdf:PDFDocument;page:PDFPage;y:number;fonts:FontSet;orientation:"portrait"|"landscape"};
const PAGE:[number,number]=[595.28,841.89],MARGIN=42,CONTENT=PAGE[0]-MARGIN*2;
const ink=rgb(.11,.16,.14),forest=rgb(.08,.25,.21),muted=rgb(.38,.46,.41),line=rgb(.84,.82,.77),warning=rgb(.99,.93,.79);

const safe=(value:string)=>value.replace(/[^\u0009\u000A\u000D\u0020-\u024F\u0900-\u097F\u2000-\u206F\u20A0-\u20CF]/g,"?");
const fontFor=(fonts:FontSet,value:string,bold=false)=>/[\u0900-\u097F]/.test(value)?(bold?fonts.devanagariBold:fonts.devanagari):(bold?fonts.latinBold:fonts.latin);
function width(fonts:FontSet,value:string,size:number,bold=false){
  const text=safe(value),font=fontFor(fonts,text,bold);
  try{return font.widthOfTextAtSize(text,size);}catch{return font.widthOfTextAtSize(text.replace(/[^\u0020-\u007E]/g,"?"),size);}
}
function wrap(fonts:FontSet,value:string,maxWidth:number,size:number,bold=false){
  const words=safe(value).replace(/\s+/g," ").trim().split(" ").filter(Boolean),lines:string[]=[];let current="";
  for(const word of words){
    const next=current?`${current} ${word}`:word;
    if(current&&width(fonts,next,size,bold)>maxWidth){lines.push(current);current=word;}
    else current=next;
    while(current&&width(fonts,current,size,bold)>maxWidth&&current.length>1){
      let split=current.length-1;
      while(split>1&&width(fonts,current.slice(0,split),size,bold)>maxWidth)split--;
      lines.push(current.slice(0,split));current=current.slice(split);
    }
  }
  if(current)lines.push(current);
  return lines.length?lines:[""];
}
function pageSize(orientation:"portrait"|"landscape"):{size:[number,number];content:number}{
  const size: [number,number]=orientation==="landscape"?[PAGE[1],PAGE[0]]:PAGE;
  return {size,content:size[0]-MARGIN*2};
}
function addPage(state:LayoutState,orientation=state.orientation){
  const layout=pageSize(orientation);state.orientation=orientation;
  state.page=state.pdf.addPage(layout.size);state.y=layout.size[1]-MARGIN;
  state.page.drawText("LedgerLift · Editable PDF export",{x:MARGIN,y:20,size:7,font:state.fonts.latin,color:muted});
}
function ensure(state:LayoutState,height:number){if(state.y-height<MARGIN)addPage(state);}
function drawText(state:LayoutState,value:string,x:number,maxWidth:number,size=9,bold=false,color=ink,lineHeight=size*1.35){
  const lines=wrap(state.fonts,value,maxWidth,size,bold);ensure(state,lines.length*lineHeight);
  for(const valueLine of lines){
    const font=fontFor(state.fonts,valueLine,bold),text=safe(valueLine);
    try{state.page.drawText(text,{x,y:state.y-size,size,font,color});}
    catch{state.page.drawText(text.replace(/[^\u0020-\u007E]/g,"?"),{x,y:state.y-size,size,font:state.fonts.latin,color});}
    state.y-=lineHeight;
  }
}
function drawSectionHeader(state:LayoutState,title:string,meta:string,reviewRequired:boolean,reason?:string){
  const content=pageSize(state.orientation).content;
  ensure(state,reason?63:44);
  state.page.drawRectangle({x:MARGIN,y:state.y-34,width:content,height:34,color:reviewRequired?warning:forest});
  drawText(state,title,MARGIN+9,content-18,11,true,reviewRequired?ink:rgb(1,1,1),14);
  drawText(state,meta,MARGIN+9,content-18,7,false,reviewRequired?rgb(.46,.29,.06):rgb(.91,.96,.93),10);
  state.y-=6;
  if(reason){drawText(state,`Review note: ${reason}`,MARGIN+8,content-16,8,true,rgb(.48,.29,.06),11);state.y-=3;}
}
function drawTable(state:LayoutState,columns:string[],rows:string[][]){
  const content=pageSize(state.orientation).content,count=Math.max(1,columns.length),cellWidth=content/count,padding=4;
  const drawRow=(values:string[],header=false)=>{
    const lineSets=Array.from({length:count},(_,index)=>wrap(state.fonts,values[index]||"",cellWidth-padding*2,header?7.5:7,header));
    const height=Math.max(20,Math.max(...lineSets.map(lines=>lines.length))*(header?10:9)+padding*2);
    ensure(state,height);
    if(header)state.page.drawRectangle({x:MARGIN,y:state.y-height,width:content,height,color:forest});
    for(let index=0;index<count;index++){
      const x=MARGIN+index*cellWidth;
      state.page.drawRectangle({x,y:state.y-height,width:cellWidth,height,borderColor:line,borderWidth:.5});
      lineSets[index].forEach((value,lineIndex)=>{
        const font=fontFor(state.fonts,value,header),text=safe(value);
        try{state.page.drawText(text,{x:x+padding,y:state.y-padding-(header?7.5:7)-lineIndex*(header?10:9),size:header?7.5:7,font,color:header?rgb(1,1,1):ink});}
        catch{state.page.drawText(text.replace(/[^\u0020-\u007E]/g,"?"),{x:x+padding,y:state.y-padding-7-lineIndex*9,size:7,font:state.fonts.latin,color:ink});}
      });
    }
    state.y-=height;
  };
  drawRow(columns,true);
  for(const row of rows){
    if(state.y-24<MARGIN){addPage(state);drawRow(columns,true);}
    drawRow(row);
  }
}

export async function buildGeneralPdfDocumentWithFonts(documentName:string,tables:GeneralPdfTable[],assets:GeneralPdfFontAssets,layout:GeneralPdfPageLayout={}){
  const pdf=await PDFDocument.create();pdf.registerFontkit(fontkit);
  const fonts:FontSet={
    latin:await pdf.embedFont(assets.latin,{subset:true}),latinBold:await pdf.embedFont(assets.latinBold,{subset:true}),
    devanagari:await pdf.embedFont(assets.devanagari,{subset:true}),devanagariBold:await pdf.embedFont(assets.devanagariBold,{subset:true}),
  };
  const state:LayoutState={pdf,page:pdf.addPage(PAGE),y:PAGE[1]-MARGIN,fonts,orientation:"portrait"};
  state.page.drawText("LEDGERLIFT EDITABLE EXTRACTION",{x:MARGIN,y:state.y-8,size:8,font:fonts.latinBold,color:muted});state.y-=24;
  drawText(state,documentName,MARGIN,CONTENT,20,true,forest,25);
  const sections=materializeGeneralPdfSections(tables);
  const order=layout.pageOrder||[],rank=new Map(order.map((page,index)=>[page,index]));
  sections.sort((left,right)=>(rank.get(left.page)??left.page)-(rank.get(right.page)??right.page));
  drawText(state,`${sections.length} unified section${sections.length===1?"":"s"} · Edited content rendered from the review workspace`,MARGIN,CONTENT,8,false,muted,11);state.y-=15;
  for(const section of sections){
    const pages=section.sourcePages||[section.page],source=pages.length===1?`Source page ${pages[0]}`:`Source pages ${pages[0]}–${pages.at(-1)}`;
    const orientation=layout.landscapePages?.includes(pages[0])?"landscape":"portrait";
    if(state.orientation!==orientation)addPage(state,orientation);
    const content=pageSize(state.orientation).content;
    drawSectionHeader(state,section.title,`${source} · ${section.cellConfidence??section.confidence}% cell confidence · ${section.structureConfidence??section.confidence}% structure confidence`,Boolean(section.reviewRequired),section.fallbackReason);
    if(section.kind==="text"){
      const value=section.text||section.rows.map(row=>row[0]||"").join("\n");
      for(const paragraph of value.split(/\n+/)){drawText(state,paragraph,MARGIN+5,content-10,8.5,false,ink,12);state.y-=4;}
    }else drawTable(state,section.columns,section.rows);
    state.y-=18;
  }
  pdf.setTitle(documentName);pdf.setAuthor("LedgerLift");pdf.setSubject("Unified editable PDF extraction");
  return pdf.save();
}
