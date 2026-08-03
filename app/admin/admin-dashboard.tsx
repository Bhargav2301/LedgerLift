"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { parseTimestamp } from "../time";

type Role="admin"|"operator"|"reviewer"|"manager";
type Status="invited"|"active"|"suspended";
type UserRow={
  id:string;email:string;name:string;designation:string;phone:string;role:Role;status:Status;workspaceId:string;workspaceName:string;
  invitedAt:string|null;acceptedAt:string|null;lastActiveAt:string|null;createdAt:string;updatedAt:string;
};
type WorkspaceRow={
  id:string;name:string;status:"active"|"suspended";legalName:string;address:string;city:string;state:string;postalCode:string;
  phone:string;website:string;gstin:string;exportFooter:string;retentionDays:number;memberCount:number;activeMemberCount:number;
  createdAt:string;updatedAt:string;
};
type AdminUserChange={name?:string;designation?:string;phone?:string;status?:"active"|"suspended";role?:Role};

const roles:Role[]=["admin","manager","reviewer","operator"];
const roleLabels:Record<Role,string>={admin:"Admin",manager:"Manager",reviewer:"Reviewer",operator:"Operator"};

function initials(name:string){return name.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase()||"CA";}
function relativeDate(value:string|null){
  if(!value)return "Never";
  const date=parseTimestamp(value);if(!date)return value;
  const delta=Date.now()-date.getTime(),days=Math.floor(delta/86400000);
  if(days===0)return "Today"; if(days===1)return "Yesterday"; if(days<30)return `${days} days ago`;
  return date.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});
}

export default function AdminDashboard({currentUser}:{currentUser:{id:string;name:string;email:string;workspaceName:string}}){
  const [users,setUsers]=useState<UserRow[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState("");
  const [query,setQuery]=useState(""),[status,setStatus]=useState("all"),[role,setRole]=useState("all"),[inviteOpen,setInviteOpen]=useState(false);
  const [notice,setNotice]=useState(""),[invitationUrl,setInvitationUrl]=useState("");
  const [form,setForm]=useState({name:"",email:"",designation:"Chartered Accountant",role:"reviewer" as Role,workspaceName:currentUser.workspaceName});
  const [editingUser,setEditingUser]=useState<UserRow|null>(null),[editForm,setEditForm]=useState({name:"",designation:"",phone:"",role:"reviewer" as Role,status:"active" as "active"|"suspended"}),[savingUser,setSavingUser]=useState(false);
  const [workspaces,setWorkspaces]=useState<WorkspaceRow[]>([]),[editingWorkspace,setEditingWorkspace]=useState<WorkspaceRow|null>(null),[savingWorkspace,setSavingWorkspace]=useState(false);

  useEffect(()=>{
    let active=true;
    const loadDirectory=()=>Promise.all([fetch("/api/admin/users",{cache:"no-store"}),fetch("/api/admin/workspaces",{cache:"no-store"})]).then(async responses=>Promise.all(responses.map(async response=>({response,payload:await response.json()})))).then(([directoryResult,workspaceResult])=>{
      if(!active)return;
      if(!directoryResult.response.ok)setError(directoryResult.payload.error||"Could not load the user directory");else setUsers(directoryResult.payload.users);
      if(!workspaceResult.response.ok)setError(workspaceResult.payload.error||"Could not load company settings");else setWorkspaces(workspaceResult.payload.workspaces);
      setLoading(false);
    }).catch(()=>{if(active){setError("Could not load the user directory");setLoading(false);}});
    const refreshVisible=()=>{if(document.visibilityState==="visible")void loadDirectory()};
    const refreshFromSettings=()=>void loadDirectory();
    const channel="BroadcastChannel" in window?new BroadcastChannel("ledgerlift-settings"):null;
    channel?.addEventListener("message",refreshFromSettings);
    const storage=(event:StorageEvent)=>{if(event.key==="ledgerlift:settings-updated")refreshFromSettings();};
    void loadDirectory();window.addEventListener("focus",refreshVisible);document.addEventListener("visibilitychange",refreshVisible);const interval=window.setInterval(()=>void loadDirectory(),30000);
    window.addEventListener("storage",storage);
    return()=>{active=false;channel?.close();window.removeEventListener("focus",refreshVisible);document.removeEventListener("visibilitychange",refreshVisible);window.removeEventListener("storage",storage);window.clearInterval(interval)};
  },[]);
  const filtered=useMemo(()=>users.filter(user=>{
    const matchesQuery=`${user.name} ${user.email} ${user.workspaceName} ${user.designation}`.toLowerCase().includes(query.toLowerCase());
    return matchesQuery&&(status==="all"||user.status===status)&&(role==="all"||user.role===role);
  }),[users,query,status,role]);
  const active=users.filter(user=>user.status==="active").length,pending=users.filter(user=>user.status==="invited").length;
  const firms=workspaces.length||new Set(users.map(user=>user.workspaceId)).size;
  const signedInUser=users.find(user=>user.id===currentUser.id),signedInName=signedInUser?.name||currentUser.name;

  async function invite(event:FormEvent){
    event.preventDefault();setError("");
    const response=await fetch("/api/admin/users",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(form)});
    const payload=await response.json();
    if(!response.ok){setError(payload.error||"Invitation could not be created");return;}
    setUsers(current=>[payload.user,...current]);setInvitationUrl(payload.invitationUrl);setNotice(`Invitation created for ${form.email}`);
  }
  async function updateUser(id:string,change:AdminUserChange){
    setError("");const response=await fetch("/api/admin/users",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({id,...change})});
    const payload=await response.json(); if(!response.ok){setError(payload.error||"User could not be updated");return false;}
    setUsers(current=>current.map(user=>user.id===id?payload.user:user));setNotice("Account settings updated");return true;
  }
  function openUserSettings(user:UserRow){
    setEditingUser(user);setEditForm({name:user.name,designation:user.designation,phone:user.phone||"",role:user.role,status:user.status==="suspended"?"suspended":"active"});setError("");
  }
  async function saveUserSettings(event:FormEvent){
    event.preventDefault();if(!editingUser)return;setSavingUser(true);
    const change:AdminUserChange={name:editForm.name,designation:editForm.designation,phone:editForm.phone,role:editForm.role};
    if(editingUser.status!=="invited")change.status=editForm.status;
    const saved=await updateUser(editingUser.id,change);setSavingUser(false);if(saved)setEditingUser(null);
  }
  async function renewInvite(user:UserRow){
    const response=await fetch("/api/admin/invitations",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:user.id})});
    const payload=await response.json();if(!response.ok){setError(payload.error||"Invitation could not be renewed");return;}
    setInvitationUrl(payload.invitationUrl);setNotice(`New invitation link created for ${user.email}`);setInviteOpen(true);
  }
  async function copyInvite(){
    await navigator.clipboard.writeText(invitationUrl);setNotice("Invitation link copied");
  }
  function openWorkspaceSettings(workspaceId:string){
    const workspace=workspaces.find(item=>item.id===workspaceId);
    if(!workspace){setError("Company settings are still loading");return;}
    setEditingWorkspace({...workspace});setError("");
  }
  async function saveWorkspaceSettings(event:FormEvent){
    event.preventDefault();if(!editingWorkspace)return;setSavingWorkspace(true);setError("");
    try{
      const response=await fetch("/api/admin/workspaces",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({id:editingWorkspace.id,company:editingWorkspace})});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.error||"Company settings could not be updated");
      const updated=payload.workspace as WorkspaceRow;
      setWorkspaces(current=>current.map(item=>item.id===updated.id?updated:item));
      setUsers(current=>current.map(user=>user.workspaceId===updated.id?{...user,workspaceName:updated.name}:user));
      setForm(current=>current.workspaceName===editingWorkspace.name?{...current,workspaceName:updated.name}:current);
      setEditingWorkspace(null);setNotice("Company settings updated across the admin dashboard");
      if("BroadcastChannel" in window){const channel=new BroadcastChannel("ledgerlift-settings");channel.postMessage({section:"company",workspaceId:updated.id,updatedAt:Date.now()});channel.close();}
    }catch(reason){setError(reason instanceof Error?reason.message:"Company settings could not be updated");}
    finally{setSavingWorkspace(false);}
  }

  return <div className="admin-shell">
    <aside className="sidebar admin-sidebar">
      <div className="brand"><span className="brand-mark">LL</span><span>LedgerLift</span></div>
      <nav aria-label="Admin navigation"><Link data-guide-nav="workspace" className="nav-item" href="/">← &nbsp; Workspace</Link><Link data-guide-nav="admin" className="nav-item active" href="/admin">User directory</Link><Link data-guide-nav="operations" className="nav-item" href="/admin/operations">Operations</Link><Link className="nav-item" href="/admin/operations#audit">Audit log</Link><Link data-guide-nav="settings" className="nav-item" href="/settings">Workspace settings</Link></nav>
      <div className="sidebar-note"><div><strong>Invite-only access</strong><span>Only approved email addresses can activate a LedgerLift account.</span></div></div>
      <div className="admin-identity"><span className="avatar">{initials(signedInName)}</span><span><strong>{signedInName}</strong><small>LedgerLift administrator</small></span></div>
    </aside>
    <main className="main admin-main">
      <header className="topbar"><div className="topbar-left"><div className="crumb">Administration / <strong>Users &amp; CAs</strong></div><nav className="dashboard-switch" aria-label="Switch dashboard"><Link href="/">Excel converter</Link><Link className="active" href="/admin">Admin users</Link><Link href="/admin/operations">Operations</Link><Link href="/settings">Settings</Link></nav></div><div className="top-actions"><span className="user-email">{currentUser.email}</span><span className="avatar light">{initials(signedInName)}</span></div></header>
      <section className="content admin-content">
        <div data-guide-target="admin-heading" className="page-heading admin-heading"><div><p className="eyebrow">ACCESS CONTROL</p><h1>Users &amp; chartered accountants</h1><p>Invite people, assign responsibilities, and control access across CA workspaces.</p></div><button className="primary" onClick={()=>{setInviteOpen(true);setInvitationUrl("");setError("")}}>+ Invite user</button></div>
        <div className="admin-metrics">
          <article className="card"><span>Total users</span><strong>{users.length}</strong><small>Across all CA workspaces</small></article>
          <article className="card"><span>Active</span><strong>{active}</strong><small>Can use LedgerLift</small></article>
          <article className="card"><span>Pending invites</span><strong>{pending}</strong><small>Awaiting acceptance</small></article>
          <article className="card"><span>CA firms</span><strong>{firms}</strong><small>Isolated workspaces</small></article>
        </div>
        {error?<div className="admin-alert" role="alert">{error}<button onClick={()=>setError("")} aria-label="Dismiss">×</button></div>:null}
        <section data-guide-target="admin-directory" className="table-card card admin-directory">
          <div className="table-tools admin-tools"><label className="search"><span aria-hidden="true">⌕</span><input aria-label="Search users" placeholder="Search name, email, CA firm" value={query} onChange={event=>setQuery(event.target.value)}/></label><select aria-label="Filter status" value={status} onChange={event=>setStatus(event.target.value)}><option value="all">All statuses</option><option value="active">Active</option><option value="invited">Invited</option><option value="suspended">Suspended</option></select><select aria-label="Filter role" value={role} onChange={event=>setRole(event.target.value)}><option value="all">All roles</option>{roles.map(item=><option value={item} key={item}>{roleLabels[item]}</option>)}</select><div className="spacer"/><span className="directory-count">{filtered.length} records</span></div>
          <div className="table-scroll"><table className="admin-table"><thead><tr><th>User / CA</th><th>Firm workspace</th><th>Role</th><th>Status</th><th>Last active</th><th>Actions</th></tr></thead><tbody>
            {loading?<tr><td colSpan={6}><div className="directory-empty">Loading secure directory…</div></td></tr>:filtered.length?filtered.map(user=><tr key={user.id}><td><div className="person-cell"><span className="person-avatar">{initials(user.name)}</span><span><strong>{user.name}</strong><small>{user.email} · {user.designation}</small>{user.phone?<small>{user.phone}</small>:null}</span></div></td><td><strong className="firm-name">{user.workspaceName}</strong><small className="workspace-id">Profile updated {relativeDate(user.updatedAt)}</small><button className="workspace-settings-link" onClick={()=>openWorkspaceSettings(user.workspaceId)}>Edit company</button></td><td><select className="role-select" aria-label={`Role for ${user.name}`} value={user.role} disabled={user.id===currentUser.id} onChange={event=>void updateUser(user.id,{role:event.target.value as Role})}>{roles.map(item=><option value={item} key={item}>{roleLabels[item]}</option>)}</select></td><td><span className={`status ${user.status}`}>{user.status}</span></td><td>{relativeDate(user.lastActiveAt||user.acceptedAt||user.invitedAt)}</td><td><div className="row-actions"><button onClick={()=>openUserSettings(user)}>Edit settings</button>{user.status==="invited"?<button onClick={()=>renewInvite(user)}>Copy invite</button>:user.id!==currentUser.id?<button onClick={()=>void updateUser(user.id,{status:user.status==="suspended"?"active":"suspended"})}>{user.status==="suspended"?"Restore":"Suspend"}</button>:<span className="self-label">You</span>}</div></td></tr>):<tr><td colSpan={6}><div className="directory-empty"><strong>No matching users</strong><span>Try changing the search or filters.</span></div></td></tr>}
          </tbody></table></div>
          <div className="table-footer"><span>Invite-only directory</span><span className="schema-note">Role changes and invitations are audit logged</span><span>Page 1 of 1</span></div>
        </section>
      </section>
    </main>
    {inviteOpen?<div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setInviteOpen(false)}}><section className="invite-modal" role="dialog" aria-modal="true" aria-labelledby="invite-title"><div className="invite-head"><div><p className="eyebrow">INVITE-ONLY ONBOARDING</p><h2 id="invite-title">Invite a user or CA</h2></div><button onClick={()=>setInviteOpen(false)} aria-label="Close">×</button></div>{invitationUrl?<div className="invite-result"><span className="result-check">✓</span><h3>Invitation ready</h3><p>Share this private link with the intended recipient. It only activates for the invited email address.</p><label>Private invitation link<input readOnly value={invitationUrl}/></label><button className="primary" onClick={copyInvite}>Copy invitation link</button><button className="ghost" onClick={()=>{setInvitationUrl("");setForm({...form,name:"",email:""})}}>Invite another user</button></div>:<form onSubmit={invite}><div className="form-grid"><label>Full name<input required value={form.name} onChange={event=>setForm({...form,name:event.target.value})} placeholder="CA Priya Sharma"/></label><label>Email address<input required type="email" value={form.email} onChange={event=>setForm({...form,email:event.target.value})} placeholder="priya@firm.in"/></label><label>Designation<input value={form.designation} onChange={event=>setForm({...form,designation:event.target.value})}/></label><label>Role<select value={form.role} onChange={event=>setForm({...form,role:event.target.value as Role})}>{roles.map(item=><option value={item} key={item}>{roleLabels[item]}</option>)}</select></label><label className="full-field">CA firm / workspace<input required value={form.workspaceName} onChange={event=>setForm({...form,workspaceName:event.target.value})}/><small>Users in different workspaces remain isolated.</small></label></div><div className="permission-note"><strong>{roleLabels[form.role]} permissions</strong><span>{form.role==="admin"?"Manage users, workspaces, reviews, and exports.":form.role==="manager"?"Monitor workspaces, assign reviews, and approve exports.":form.role==="reviewer"?"Review and correct statements before export.":"Upload, process, and prepare statements for review."}</span></div><div className="modal-actions"><button type="button" className="ghost" onClick={()=>setInviteOpen(false)}>Cancel</button><button className="primary" type="submit">Create invitation</button></div></form>}</section></div>:null}
    {editingUser?<div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setEditingUser(null)}}><section className="invite-modal account-settings-modal" role="dialog" aria-modal="true" aria-labelledby="account-settings-title"><div className="invite-head"><div><p className="eyebrow">ACCOUNT SETTINGS</p><h2 id="account-settings-title">Edit {editingUser.name}</h2></div><button onClick={()=>setEditingUser(null)} aria-label="Close account settings">×</button></div><form onSubmit={saveUserSettings}><div className="account-summary"><span className="person-avatar">{initials(editingUser.name)}</span><span><strong>{editingUser.email}</strong><small>{editingUser.workspaceName} · Authentication email cannot be changed</small></span></div><div className="form-grid"><label>Full name<input required value={editForm.name} onChange={event=>setEditForm({...editForm,name:event.target.value})}/></label><label>Email address<input value={editingUser.email} readOnly/></label><label>Designation<input value={editForm.designation} onChange={event=>setEditForm({...editForm,designation:event.target.value})}/></label><label>Phone number<input value={editForm.phone} onChange={event=>setEditForm({...editForm,phone:event.target.value})}/></label><label>Workspace role<select value={editForm.role} disabled={editingUser.id===currentUser.id} onChange={event=>setEditForm({...editForm,role:event.target.value as Role})}>{roles.map(item=><option value={item} key={item}>{roleLabels[item]}</option>)}</select>{editingUser.id===currentUser.id?<small>Your own administrator role is protected.</small>:null}</label>{editingUser.status==="invited"?<label>Account status<input value="Invitation pending" readOnly/><small>Access activates when the invitation is accepted.</small></label>:<label>Account status<select value={editForm.status} disabled={editingUser.id===currentUser.id} onChange={event=>setEditForm({...editForm,status:event.target.value as "active"|"suspended"})}><option value="active">Active</option><option value="suspended">Suspended</option></select></label>}</div><div className="permission-note"><strong>One shared profile record</strong><span>Changes saved here appear in this directory and in the user&apos;s personal Settings page.</span></div><div className="modal-actions"><button type="button" className="ghost" onClick={()=>setEditingUser(null)}>Cancel</button><button className="primary" type="submit" disabled={savingUser}>{savingUser?"Saving…":"Save account settings"}</button></div></form></section></div>:null}
    {editingWorkspace?<div className="modal-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setEditingWorkspace(null)}}><section className="invite-modal account-settings-modal company-settings-modal" role="dialog" aria-modal="true" aria-labelledby="company-settings-title"><div className="invite-head"><div><p className="eyebrow">COMPANY SETTINGS</p><h2 id="company-settings-title">Edit {editingWorkspace.name}</h2></div><button onClick={()=>setEditingWorkspace(null)} aria-label="Close company settings">×</button></div><form onSubmit={saveWorkspaceSettings}><div className="account-summary"><span className="person-avatar">{initials(editingWorkspace.name)}</span><span><strong>{editingWorkspace.memberCount} account{editingWorkspace.memberCount===1?"":"s"}</strong><small>{editingWorkspace.activeMemberCount} active · Workspace data remains isolated by company id</small></span></div><div className="form-grid"><label>Workspace name<input required value={editingWorkspace.name} onChange={event=>setEditingWorkspace({...editingWorkspace,name:event.target.value})}/></label><label>Legal business name<input value={editingWorkspace.legalName} onChange={event=>setEditingWorkspace({...editingWorkspace,legalName:event.target.value})}/></label><label className="full-field">Registered address<input value={editingWorkspace.address} onChange={event=>setEditingWorkspace({...editingWorkspace,address:event.target.value})}/></label><label>City<input value={editingWorkspace.city} onChange={event=>setEditingWorkspace({...editingWorkspace,city:event.target.value})}/></label><label>State<input value={editingWorkspace.state} onChange={event=>setEditingWorkspace({...editingWorkspace,state:event.target.value})}/></label><label>Postal code<input value={editingWorkspace.postalCode} onChange={event=>setEditingWorkspace({...editingWorkspace,postalCode:event.target.value})}/></label><label>Company phone<input value={editingWorkspace.phone} onChange={event=>setEditingWorkspace({...editingWorkspace,phone:event.target.value})}/></label><label>Website<input value={editingWorkspace.website} onChange={event=>setEditingWorkspace({...editingWorkspace,website:event.target.value})}/></label><label>GSTIN<input value={editingWorkspace.gstin} onChange={event=>setEditingWorkspace({...editingWorkspace,gstin:event.target.value})}/></label><label className="full-field">Default export footer<input value={editingWorkspace.exportFooter} onChange={event=>setEditingWorkspace({...editingWorkspace,exportFooter:event.target.value})}/></label><label>Conversion retention<select value={editingWorkspace.retentionDays} onChange={event=>setEditingWorkspace({...editingWorkspace,retentionDays:Number(event.target.value)})}><option value={90}>90 days</option><option value={180}>180 days</option><option value={365}>1 year</option><option value={1095}>3 years</option><option value={3650}>10 years</option></select></label></div><div className="permission-note"><strong>Immediate directory refresh</strong><span>Saving updates every account row for this company and future workspace exports.</span></div><div className="modal-actions"><button type="button" className="ghost" onClick={()=>setEditingWorkspace(null)}>Cancel</button><button className="primary" type="submit" disabled={savingWorkspace}>{savingWorkspace?"Saving…":"Save company settings"}</button></div></form></section></div>:null}
    {notice?<div className="toast" onAnimationEnd={()=>setTimeout(()=>setNotice(""),2200)}>✓ {notice}</div>:null}
  </div>;
}
