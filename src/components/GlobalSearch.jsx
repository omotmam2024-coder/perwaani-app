import { useEffect, useRef, useState } from "react";
import { Icon } from "./ui";
import { money } from "../lib/format";
import { useDebounce } from "../lib/hooks";
import { fromDB } from "../lib/records";
import { SUPABASE_KEY, SUPABASE_URL, getSession, searchTerm } from "../lib/supabase";
import { TRANSFER_COLUMNS, statusLabel, transferFromDB } from "../lib/transfers";


/* ══════════════════════════════════════════════
   GLOBAL SEARCH
══════════════════════════════════════════════ */
export function GlobalSearch({ onNavigate }) {
  const [query,setQuery]=useState(""),[results,setResults]=useState(null),[loading,setLoading]=useState(false),[open,setOpen]=useState(false);
  const dq=useDebounce(query,350),wrapRef=useRef(null);
  useEffect(()=>{
    if(!dq.trim()){setResults(null);setOpen(false);return;}
    const token=getSession()?.token;
    if(!token) return;
    setLoading(true);
    const q=searchTerm(dq);
    if(!q){setResults(null);setOpen(false);setLoading(false);return;}
    const searchTable=(table,mapper)=>{
      const cols={cargo:["sender_name","receiver_name"],tickets:["passenger_name"],bookings:["passenger_name"],transfers:["sender_name","receiver_name"]}[table];
      const filter=cols.map(c=>`${c}.ilike.*${encodeURIComponent(q)}*`).join(",");
      const url=`${SUPABASE_URL}/rest/v1/${table}?order=created_at.desc&or=(${filter})${table==="transfers"?`&select=${TRANSFER_COLUMNS}`:""}`;
      const headers={"Content-Type":"application/json","apikey":SUPABASE_KEY,"Authorization":`Bearer ${token}`};
      return fetch(url,{headers}).then(r=>r.ok?r.json():[]).then(d=>Array.isArray(d)?d.map(mapper):[]).catch(()=>[]);
    };
    Promise.all([searchTable("cargo",fromDB.cargo),searchTable("tickets",fromDB.tickets),searchTable("bookings",fromDB.bookings),searchTable("transfers",transferFromDB)])
      .then(([c,t,b,tr])=>{setResults({cargo:c.slice(0,5),tickets:t.slice(0,5),bookings:b.slice(0,5),transfers:tr.slice(0,5)});setOpen(true);})
      .finally(()=>setLoading(false));
  },[dq]);
  useEffect(()=>{const h=e=>{if(wrapRef.current&&!wrapRef.current.contains(e.target))setOpen(false);};document.addEventListener("mousedown",h);return()=>document.removeEventListener("mousedown",h);},[]);
  const total=results?results.cargo.length+results.tickets.length+results.bookings.length+results.transfers.length:0;
  const clear=()=>{setQuery("");setResults(null);setOpen(false);};
  const go=page=>{onNavigate(page);clear();};
  const Group=({title,rows,page,render})=>rows.length>0&&(
    <div role="group" aria-label={title}>
      <div className="gresults-group">{title}</div>
      {rows.map(r=><button type="button" key={r.id} className="gresult" onClick={()=>go(page)}>{render(r)}</button>)}
    </div>
  );
  return (
    <div className="gsearch" ref={wrapRef} onKeyDown={e=>{if(e.key==="Escape")setOpen(false);}}>
      <Icon name="search" size={16}/>
      <input className="input" type="search" placeholder="Find a sender, receiver or passenger" aria-label="Search all records" value={query} onChange={e=>setQuery(e.target.value)} onFocus={()=>results&&setOpen(true)}/>
      {loading&&<span className="gsearch-end" aria-hidden="true"><span className="spinner"/></span>}
      {!loading&&query&&<button type="button" className="gsearch-end" onClick={clear} aria-label="Clear search"><Icon name="close" size={14}/></button>}
      {open&&results&&(
        <div className="gresults">
          {total===0?<div className="gresults-empty">No records match &ldquo;{query}&rdquo;</div>:<>
            <Group title="Cargo" rows={results.cargo} page="cargo" render={r=><>
              <span className="gresult-main">{r.senderName} to {r.receiverName}</span>
              <span className="gresult-sub">{r.description} {r.receivingDate}</span>
              <span className="gresult-amt">{money("SSP",r.amount)}</span></>}/>
            <Group title="Tickets" rows={results.tickets} page="ticketing" render={r=><>
              <span className="gresult-main">{r.passengerName}</span>
              <span className="gresult-sub">#{r.ticketNo} {r.from} to {r.to}</span>
              <span className="gresult-amt">{money("$",r.fees)}</span></>}/>
            <Group title="Bookings" rows={results.bookings} page="bookings" render={r=><>
              <span className="gresult-main">{r.passengerName}</span>
              <span className="gresult-sub">{r.bookingId} {r.from} to {r.to}, {r.seatClass}</span>
              <span className="gresult-amt">{money("$",r.total)}</span></>}/>
            <Group title="Transfers" rows={results.transfers} page="transfers" render={r=><>
              <span className="gresult-main">{r.senderName} to {r.receiverName}</span>
              <span className="gresult-sub">{r.ref} {r.senderOffice} to {r.receiverOffice}, {statusLabel(r.status).toLowerCase()}</span>
              <span className="gresult-amt">{money(r.payoutCurrency,r.payoutAmount)}</span></>}/>
          </>}
        </div>
      )}
    </div>
  );
}
