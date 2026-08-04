"use client";

import { useState } from "react";

export default function ProductGuideReplay(){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function replay(){
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/product-guide",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"start_replay"})});
      if(!response.ok)throw new Error("Replay could not be started");
      window.location.assign("/?guide=replay");
    }catch{setError("The tutorial could not be started. Refresh the page and try again.");setBusy(false);}
  }
  return <div data-guide-target="guide-replay" className="guide-replay-panel">
    <div><p className="eyebrow">INTERACTIVE WALKTHROUGH</p><h2>Learn one tab at a time</h2><p>Restart the animated tutorial from the Workspace. Each tab explains itself only after you open it, and you can skip the run at any point.</p></div>
    <button className="primary" onClick={replay} disabled={busy}>{busy?"Starting tutorial…":"Replay step-by-step tutorial"}</button>
    {error?<span className="inline-error" role="alert">{error}</span>:null}
  </div>;
}
