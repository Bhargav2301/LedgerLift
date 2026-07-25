"use client";

import regularUrl from "dejavu-fonts-ttf/ttf/DejaVuSans.ttf?url";
import boldUrl from "dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf?url";
import { buildGeneralPdfDocumentWithFonts, type GeneralPdfPageLayout } from "./general-pdf-render.ts";
import type { GeneralPdfTable } from "./general-pdf-extractor.ts";

async function fontBytes(url:string){const response=await fetch(url);if(!response.ok)throw new Error("PDF export fonts could not be loaded");return response.arrayBuffer();}

export async function buildGeneralPdfDocument(documentName:string,tables:GeneralPdfTable[],layout:GeneralPdfPageLayout={}){
  const [regular,bold]=await Promise.all([fontBytes(regularUrl),fontBytes(boldUrl)]);
  return buildGeneralPdfDocumentWithFonts(documentName,tables,{latin:regular,latinBold:bold,devanagari:regular.slice(0),devanagariBold:bold.slice(0)},layout);
}
