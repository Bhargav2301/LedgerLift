"use client";

import { useState } from "react";

export default function InviteAccept({token}:{token:string}){
  const [error,setError]=useState(""),[working,setWorking]=useState(false);
  async function accept(){
    setWorking(true);setError("");
    const response=await fetch("/api/invitations/accept",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({token})});
    const payload=await response.json();
    if(!response.ok){setError(payload.error||"Invitation could not be accepted");setWorking(false);return;}
    window.location.href="/";
  }
  return <><button className="primary" onClick={accept} disabled={working}>{working?"Activating account…":"Accept invitation"}</button>{error?<p className="inline-error" role="alert">{error}</p>:null}</>;
}
