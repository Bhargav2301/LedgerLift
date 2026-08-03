"use client";

import { PDFDocument } from "pdf-lib";
import { createQpdfRunner, type QpdfRunner } from "qpdf-run";

export type PdfSecurityInspection={encrypted:boolean;pages:number};

let runnerPromise:Promise<QpdfRunner>|null=null;

function securityRunner(){
  runnerPromise??=createQpdfRunner({env:"browser",timeoutMs:120_000});
  return runnerPromise;
}

function safePdfName(value:string){
  return value.replace(/\.[^.]+$/,"" ).replace(/[^a-z0-9._-]+/gi,"_").replace(/^_+|_+$/g,"")||"document";
}

function trailerHasEncryption(bytes:Uint8Array){
  const decoder=new TextDecoder("latin1"),tailStart=Math.max(0,bytes.length-1024*1024);
  const head=decoder.decode(bytes.subarray(0,Math.min(bytes.length,64*1024)));
  const tail=decoder.decode(bytes.subarray(tailStart));
  return /\/Encrypt\b/.test(`${head}\n${tail}`);
}

export async function inspectPdfSecurity(bytes:Uint8Array):Promise<PdfSecurityInspection>{
  try{
    const pdf=await PDFDocument.load(bytes.slice(),{ignoreEncryption:false});
    return {encrypted:false,pages:pdf.getPageCount()};
  }catch(reason){
    const detail=reason instanceof Error?`${reason.name} ${reason.message}`:String(reason);
    if(trailerHasEncryption(bytes)||/encrypt|password/i.test(detail))return {encrypted:true,pages:0};
    throw new Error("This file is not a readable PDF");
  }
}

function validatePassword(password:string){
  const length=new TextEncoder().encode(password).length;
  if(!password)throw new Error("Enter a PDF password");
  if(length>127)throw new Error("Use a password no longer than 127 UTF-8 bytes");
}

function randomOwnerPassword(){
  const bytes=crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes,value=>value.toString(16).padStart(2,"0")).join("");
}

export async function unlockPdfBytes(bytes:Uint8Array,password:string){
  validatePassword(password);
  const runner=await securityRunner();
  try{
    const output=await runner.runOne({
      input:bytes,inputName:"locked.pdf",outputName:"unlocked.pdf",
      args:[`--password=${password}`,"--decrypt","--","locked.pdf","unlocked.pdf"],
    });
    const inspection=await inspectPdfSecurity(output);
    if(inspection.encrypted)throw new Error("The PDF remained encrypted");
    return output;
  }catch{
    throw new Error("Incorrect password or unsupported PDF encryption");
  }
}

export async function protectPdfBytes(bytes:Uint8Array,password:string){
  validatePassword(password);
  if(password.length<4)throw new Error("Use a password with at least 4 characters");
  const inspection=await inspectPdfSecurity(bytes);
  if(inspection.encrypted)throw new Error("Unlock the PDF before applying a new password");
  const runner=await securityRunner(),ownerPassword=randomOwnerPassword();
  try{
    const output=await runner.runOne({
      input:bytes,inputName:"source.pdf",outputName:"protected.pdf",
      args:["--encrypt",password,ownerPassword,"256","--","source.pdf","protected.pdf"],
    });
    const protectedInspection=await inspectPdfSecurity(output);
    if(!protectedInspection.encrypted)throw new Error("Password protection was not applied");
    return output;
  }catch(reason){
    if(reason instanceof Error&&/password|unlock/i.test(reason.message))throw reason;
    throw new Error("The PDF could not be password-protected");
  }
}

export function unlockedPdfName(value:string){return `${safePdfName(value)}_unlocked.pdf`;}
export function protectedPdfName(value:string){return `${safePdfName(value)}_protected.pdf`;}
