"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import {usePathname} from "next/navigation";

const DESKTOP_PREFERENCE="ledgerlift.sidebar.desktop.collapsed";

export default function UniversalSidebarToggle(){
  const pathname=usePathname();
  const shellRef=useRef<HTMLElement|null>(null);
  const mediaRef=useRef<MediaQueryList|null>(null);
  const [active,setActive]=useState(false);
  const [collapsed,setCollapsed]=useState(true);
  const [sidebarId,setSidebarId]=useState("ledgerlift-primary-sidebar");

  const applyCollapsed=useCallback((next:boolean,persist=true)=>{
    const shell=shellRef.current;
    if(!shell)return;
    shell.classList.toggle("sidebar-collapsed",next);
    const mobile=mediaRef.current?.matches??false;
    document.body.classList.toggle("sidebar-overlay-open",mobile&&!next);
    if(persist&&!mobile)window.localStorage.setItem(DESKTOP_PREFERENCE,String(next));
    setCollapsed(next);
  },[]);

  useEffect(()=>{
    const sidebar=document.querySelector<HTMLElement>("aside.sidebar");
    const shell=sidebar?.closest<HTMLElement>(".app-shell, .admin-shell")??null;
    if(!sidebar||!shell){
      shellRef.current?.classList.remove("sidebar-collapsed");
      shellRef.current=null;
      mediaRef.current=null;
      document.body.classList.remove("sidebar-overlay-open");
      queueMicrotask(()=>setActive(false));
      return;
    }

    shellRef.current=shell;
    const id=sidebar.id||"ledgerlift-primary-sidebar";
    sidebar.id=id;
    queueMicrotask(()=>{
      setSidebarId(id);
      setActive(true);
    });

    const media=window.matchMedia("(max-width: 760px)");
    mediaRef.current=media;
    const desktopPreference=window.localStorage.getItem(DESKTOP_PREFERENCE)==="true";
    applyCollapsed(media.matches?true:desktopPreference,false);

    const handleViewport=(event:MediaQueryListEvent)=>{
      const next=event.matches?true:window.localStorage.getItem(DESKTOP_PREFERENCE)==="true";
      applyCollapsed(next,false);
    };
    const handleEscape=(event:KeyboardEvent)=>{
      if(event.key==="Escape")applyCollapsed(true,false);
    };
    const handleNavigation=(event:MouseEvent)=>{
      if(!media.matches)return;
      const target=event.target as Element|null;
      if(target?.closest("nav a, nav button"))applyCollapsed(true,false);
    };

    media.addEventListener("change",handleViewport);
    window.addEventListener("keydown",handleEscape);
    sidebar.addEventListener("click",handleNavigation);
    return ()=>{
      media.removeEventListener("change",handleViewport);
      window.removeEventListener("keydown",handleEscape);
      sidebar.removeEventListener("click",handleNavigation);
      shell.classList.remove("sidebar-collapsed");
      document.body.classList.remove("sidebar-overlay-open");
    };
  },[applyCollapsed,pathname]);

  return <>
    <button
      className={`universal-sidebar-toggle ${collapsed?"is-collapsed":"is-open"}`}
      type="button"
      aria-controls={sidebarId}
      aria-expanded={active&&!collapsed}
      aria-label={collapsed?"Open navigation menu":"Close navigation menu"}
      title={collapsed?"Open navigation menu":"Close navigation menu"}
      hidden={!active}
      onClick={()=>applyCollapsed(!collapsed)}
    >
      <span/><span/><span/>
    </button>
    {active&&!collapsed?<button className="universal-sidebar-backdrop" type="button" aria-label="Close navigation menu" onClick={()=>applyCollapsed(true,false)}/>:null}
  </>;
}
