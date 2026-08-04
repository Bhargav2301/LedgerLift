"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";

type CurrentUser={name:string;email:string;role:"admin"|"operator"|"reviewer"|"manager";workspaceName:string};
type Profile={name:string;email:string;designation:string;phone:string;role:string};
type Company={name:string;legalName:string;address:string;city:string;state:string;postalCode:string;phone:string;website:string;gstin:string;exportFooter:string;retentionDays:number};

const blankCompany:Company={name:"",legalName:"",address:"",city:"",state:"",postalCode:"",phone:"",website:"",gstin:"",exportFooter:"Prepared with LedgerLift",retentionDays:365};
const initials=(value:string)=>value.split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase();
function announceSettingsUpdate(section:"profile"|"company"){
  const detail={section,updatedAt:Date.now()};
  if("BroadcastChannel" in window){const channel=new BroadcastChannel("ledgerlift-settings");channel.postMessage(detail);channel.close();}
  window.localStorage.setItem("ledgerlift:settings-updated",JSON.stringify(detail));
}

export default function SettingsClient({currentUser}:{currentUser:CurrentUser}){
  const [profile,setProfile]=useState<Profile>({name:currentUser.name,email:currentUser.email,designation:"",phone:"",role:currentUser.role});
  const [company,setCompany]=useState<Company>({...blankCompany,name:currentUser.workspaceName});
  const [loading,setLoading]=useState(true),[saving,setSaving]=useState(""),[notice,setNotice]=useState(""),[error,setError]=useState("");
  useEffect(()=>{fetch("/api/settings",{cache:"no-store"}).then(async response=>({response,payload:await response.json()})).then(({response,payload})=>{if(!response.ok)throw new Error(payload.error||"Could not load settings");setProfile(payload.profile);setCompany({...blankCompany,...payload.company});}).catch(reason=>setError(String(reason.message||reason))).finally(()=>setLoading(false));},[]);
  async function save(event:FormEvent,section:"profile"|"company"){
    event.preventDefault();setSaving(section);setError("");setNotice("");
    const controller=new AbortController(),timeout=window.setTimeout(()=>controller.abort(),15000);
    try{
      const response=await fetch("/api/settings",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({section,[section]:section==="profile"?profile:company}),signal:controller.signal});
      const payload=await response.json().catch(()=>({error:"The settings service returned an unreadable response"}));
      if(!response.ok)throw new Error(payload.error||"Could not save settings");
      if(section==="profile"&&payload.profile)setProfile(payload.profile);
      if(section==="company"&&payload.company)setCompany({...blankCompany,...payload.company});
      announceSettingsUpdate(section);
      setNotice(section==="profile"?"Personal details saved and synced to the admin directory":"Company and export defaults saved across the workspace");
    }catch(reason){
      const timedOut=reason instanceof DOMException&&reason.name==="AbortError";
      setError(timedOut?"Saving took too long. No fields were cleared—please try again.":reason instanceof Error?reason.message:"Could not save settings");
    }finally{window.clearTimeout(timeout);setSaving("");}
  }
  return <div className="app-shell">
    <aside className="sidebar settings-sidebar"><div className="brand"><span className="brand-mark">LL</span><span>LedgerLift</span></div><nav aria-label="Settings navigation"><Link data-guide-nav="workspace" className="nav-item" href="/">Workspace</Link><Link data-guide-nav="settings" className="nav-item active" href="/settings">Settings</Link>{currentUser.role==="admin"?<><Link data-guide-nav="admin" className="nav-item" href="/admin">Admin users</Link><Link data-guide-nav="operations" className="nav-item" href="/admin/operations">Operations</Link></>:null}<Link data-guide-nav="product-guide" className="nav-item" href="/help">Product guide</Link></nav><div className="sidebar-note"><div><strong>Workspace identity</strong><span>Company details are stamped into future Excel exports.</span></div></div><div className="admin-identity"><span className="avatar">{initials(currentUser.name)}</span><span><strong>{currentUser.name}</strong><small>{currentUser.email}</small></span></div></aside>
    <main className="main settings-main"><header className="topbar"><div className="topbar-left"><div className="crumb">Account / <strong>Settings</strong></div>{currentUser.role==="admin"?<nav className="dashboard-switch"><Link href="/">Excel converter</Link><Link href="/admin">Admin users</Link><Link href="/admin/operations">Operations</Link><Link className="active" href="/settings">Settings</Link></nav>:null}</div><div className="top-actions"><span className="user-email">{currentUser.email}</span><span className="avatar light">{initials(currentUser.name)}</span></div></header>
      <section className="content settings-content"><div className="page-heading settings-heading"><div><p className="eyebrow">ACCOUNT CONTINUITY</p><h1>Personal &amp; company settings</h1><p>Manage the identity attached to this login, workspace, and future exports.</p></div></div>{error?<div className="settings-alert error" role="alert">{error}</div>:null}{notice?<div className="settings-alert success" role="status">{notice}</div>:null}
        {loading?<div className="card settings-loading">Loading secure settings…</div>:<div className="settings-grid">
          <form data-guide-target="profile-settings" className="card settings-card" aria-busy={saving==="profile"} onSubmit={event=>save(event,"profile")}><div className="settings-card-head"><div><p className="eyebrow">PERSONAL</p><h2>Profile details</h2></div><span className="status ready">Active</span></div><div className="settings-fields"><label>Full name<input required value={profile.name} onChange={event=>setProfile({...profile,name:event.target.value})}/></label><label>Email address<input value={profile.email} readOnly/><small>Email is controlled by your authenticated ChatGPT account.</small></label><label>Designation<input value={profile.designation} onChange={event=>setProfile({...profile,designation:event.target.value})}/></label><label>Phone number<input value={profile.phone} onChange={event=>setProfile({...profile,phone:event.target.value})}/></label><label>Workspace role<input value={profile.role} readOnly/></label></div><div className="settings-actions"><button className="primary" disabled={!!saving}>{saving==="profile"?"Saving…":"Save profile"}</button></div></form>
          <form data-guide-target="company-settings" className="card settings-card company-card" aria-busy={saving==="company"} onSubmit={event=>save(event,"company")}><div className="settings-card-head"><div><p className="eyebrow">COMPANY</p><h2>CA firm &amp; export identity</h2></div>{currentUser.role!=="admin"?<span className="status invited">Admin managed</span>:null}</div><fieldset disabled={currentUser.role!=="admin"||!!saving}><div className="settings-fields two-column"><label>Workspace name<input required value={company.name} onChange={event=>setCompany({...company,name:event.target.value})}/></label><label>Legal business name<input value={company.legalName} onChange={event=>setCompany({...company,legalName:event.target.value})}/></label><label className="wide">Registered address<textarea value={company.address} onChange={event=>setCompany({...company,address:event.target.value})}/></label><label>City<input value={company.city} onChange={event=>setCompany({...company,city:event.target.value})}/></label><label>State<input value={company.state} onChange={event=>setCompany({...company,state:event.target.value})}/></label><label>Postal code<input value={company.postalCode} onChange={event=>setCompany({...company,postalCode:event.target.value})}/></label><label>Company phone<input value={company.phone} onChange={event=>setCompany({...company,phone:event.target.value})}/></label><label>Website<input value={company.website} onChange={event=>setCompany({...company,website:event.target.value})}/></label><label>GSTIN<input value={company.gstin} onChange={event=>setCompany({...company,gstin:event.target.value})}/></label><label className="wide">Default export footer<input value={company.exportFooter} onChange={event=>setCompany({...company,exportFooter:event.target.value})}/></label><label>Conversion retention<select value={company.retentionDays} onChange={event=>setCompany({...company,retentionDays:Number(event.target.value)})}><option value={90}>90 days</option><option value={180}>180 days</option><option value={365}>1 year</option><option value={1095}>3 years</option><option value={3650}>10 years</option></select></label></div><div className="settings-actions"><button className="primary" disabled={!!saving}>{saving==="company"?"Saving…":"Save company details"}</button></div></fieldset></form>
          <section className="card settings-card security-card"><div className="settings-card-head"><div><p className="eyebrow">SECURITY</p><h2>Sign-in &amp; password</h2></div></div><p>LedgerLift uses your authenticated ChatGPT account. Passwords are never stored by LedgerLift, so password changes and multi-factor security are managed by your ChatGPT account.</p><a className="secondary" href="/signout-with-chatgpt?return_to=%2Fsettings">Sign out and switch account</a></section>
        </div>}
      </section>
    </main>
  </div>;
}
