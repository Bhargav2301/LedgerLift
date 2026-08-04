"use client";

import Image from "next/image";
import { PointerEvent, useMemo, useState } from "react";
import { normalizeRedactionBox, type PdfRedactionBox, type PdfRedactionPage } from "../pdf-redaction";

type Props={pages:PdfRedactionPage[];boxes:PdfRedactionBox[];onChange:(boxes:PdfRedactionBox[])=>void};

export default function PdfRedactionEditor({pages,boxes,onChange}:Props){
  const [pageNumber,setPageNumber]=useState(1),[draft,setDraft]=useState<PdfRedactionBox|null>(null);
  const page=pages.find(item=>item.pageNumber===pageNumber)||pages[0];
  const pageBoxes=useMemo(()=>boxes.filter(box=>box.pageNumber===page?.pageNumber),[boxes,page?.pageNumber]);

  function point(event:PointerEvent<HTMLElement>){
    const rect=event.currentTarget.getBoundingClientRect();
    return {x:(event.clientX-rect.left)/rect.width,y:(event.clientY-rect.top)/rect.height};
  }
  function begin(event:PointerEvent<HTMLElement>){
    if(!page)return;event.currentTarget.setPointerCapture(event.pointerId);
    const next=point(event);setDraft({pageNumber:page.pageNumber,x:next.x,y:next.y,width:0,height:0});
  }
  function move(event:PointerEvent<HTMLElement>){
    if(!draft)return;const next=point(event);setDraft({...draft,width:next.x-draft.x,height:next.y-draft.y});
  }
  function finish(event:PointerEvent<HTMLElement>){
    if(!draft)return;const normalized=normalizeRedactionBox(draft);setDraft(null);
    if(normalized.width<.006||normalized.height<.006)return;
    onChange([...boxes,normalized]);event.currentTarget.releasePointerCapture(event.pointerId);
  }
  if(!page)return null;
  const visibleDraft=draft?normalizeRedactionBox(draft):null;
  return <section className="pdf-redaction-editor" aria-label="Visual redaction editor">
    <header><div><strong>Visual redaction review</strong><span>Draw boxes over every item to remove. The output is flattened so hidden text, annotations, and metadata are not retained.</span></div><select aria-label="Redaction page" value={page.pageNumber} onChange={event=>{setPageNumber(Number(event.target.value));setDraft(null)}}>{pages.map(item=><option key={item.pageNumber} value={item.pageNumber}>Page {item.pageNumber}</option>)}</select></header>
    <div className="pdf-redaction-surface" style={{aspectRatio:`${page.width}/${page.height}`}} onPointerDown={begin} onPointerMove={move} onPointerUp={finish} onPointerCancel={()=>setDraft(null)}>
      <Image unoptimized draggable={false} width={Math.round(page.width)} height={Math.round(page.height)} src={page.preview} alt={`PDF page ${page.pageNumber} for redaction`}/>
      {pageBoxes.map((box,index)=><button type="button" aria-label={`Remove redaction ${index+1} from page ${page.pageNumber}`} title="Click to remove this redaction" className="pdf-redaction-box" key={`${box.pageNumber}-${index}`} style={{left:`${box.x*100}%`,top:`${box.y*100}%`,width:`${box.width*100}%`,height:`${box.height*100}%`}} onPointerDown={event=>event.stopPropagation()} onClick={()=>onChange(boxes.filter(item=>item!==box))}/>) }
      {visibleDraft?<span className="pdf-redaction-box draft" style={{left:`${visibleDraft.x*100}%`,top:`${visibleDraft.y*100}%`,width:`${visibleDraft.width*100}%`,height:`${visibleDraft.height*100}%`}}/>:null}
    </div>
    <footer><span>{boxes.length} redaction area{boxes.length===1?"":"s"} across {new Set(boxes.map(box=>box.pageNumber)).size} page{new Set(boxes.map(box=>box.pageNumber)).size===1?"":"s"}</span><button type="button" className="secondary compact" disabled={!pageBoxes.length} onClick={()=>onChange(boxes.filter(box=>box.pageNumber!==page.pageNumber))}>Clear page {page.pageNumber}</button><button type="button" className="secondary compact" disabled={!boxes.length} onClick={()=>onChange([])}>Clear all</button></footer>
  </section>;
}
