import { useEffect, useRef, useState } from "react";
import { Icon } from "./ui";
import { money, niceDate, usd } from "../lib/format";
import { useDebounce } from "../lib/hooks";
import { fromDB } from "../lib/records";
import { sb, searchTerm } from "../lib/supabase";
import { TRANSFER_COLUMNS, statusLabel, transferFromDB } from "../lib/transfers";


/* ══════════════════════════════════════════════
   GLOBAL SEARCH
══════════════════════════════════════════════ */
export function GlobalSearch({ onNavigate }) {
  const [query,setQuery]=useState(""),[results,setResults]=useState(null),[loading,setLoading]=useState(false),[open,setOpen]=useState(false),[failed,setFailed]=useState(false);
  const dq=useDebounce(query,350),wrapRef=useRef(null);
  useEffect(()=>{
    const q=searchTerm(dq).replace(/^#/,"");
    if(!q){setResults(null);setOpen(false);setLoading(false);return undefined;}
    let live=true;   // false once a newer search has started
    setLoading(true);setFailed(false);
    const search=(table,cols,mapper,columns="*")=>{
      const any=cols.map(c=>`${c}.ilike.*${encodeURIComponent(q)}*`);
      if(table==="tickets"&&/^\d{1,9}$/.test(q))any.push(`ticket_no.eq.${Number(q)}`);   // a number column
      return sb.query(`${table}?order=created_at.desc&limit=5&select=${columns}&or=(${any.join(",")})`).then(rows=>rows.map(mapper));
    };
    Promise.all([
      search("cargo",["sender_name","receiver_name","sender_contact","receiver_contact"],fromDB.cargo),
      search("tickets",["passenger_name","phone"],fromDB.tickets),
      search("bookings",["passenger_name","phone","booking_id"],fromDB.bookings),
      search("transfers",["sender_name","receiver_name","sender_phone","receiver_phone","ref"],transferFromDB,TRANSFER_COLUMNS),
    ]).then(([cargo,tickets,bookings,transfers])=>{if(live)setResults({cargo,tickets,bookings,transfers});},
      ()=>{if(live){setResults(null);setFailed(true);}})
      .finally(()=>{if(live){setLoading(false);setOpen(true);}});
    return()=>{live=false;};
  },[dq]);
  useEffect(()=>{const h=e=>{if(wrapRef.current&&!wrapRef.current.contains(e.target))setOpen(false);};document.addEventListener("mousedown",h);return()=>document.removeEventListener("mousedown",h);},[]);
  const total=results?results.cargo.length+results.tickets.length+results.bookings.length+results.transfers.length:0;
  const clear=()=>{setQuery("");setResults(null);setFailed(false);setOpen(false);};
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
      <input className="input" type="search" placeholder="Search all records" aria-label="Search all records" value={query} onChange={e=>setQuery(e.target.value)} onFocus={()=>(results||failed)&&setOpen(true)}/>
      {loading&&<span className="gsearch-end" aria-hidden="true"><span className="spinner"/></span>}
      {!loading&&query&&<button type="button" className="gsearch-end" onClick={clear} aria-label="Clear search"><Icon name="close" size={14}/></button>}
      {open&&failed&&<div className="gresults"><div className="gresults-empty" role="alert">Couldn&rsquo;t search. Check the internet connection and try again.</div></div>}
      {open&&results&&(
        <div className="gresults">
          {total===0?<div className="gresults-empty">No records match &ldquo;{query}&rdquo;</div>:<>
            <Group title="Cargo" rows={results.cargo} page="cargo" render={r=><>
              <span className="gresult-main">{r.senderName} to {r.receiverName}</span>
              <span className="gresult-sub">{r.description}, {niceDate(r.receivingDate)}</span>
              <span className="gresult-amt">{money("SSP",r.amount)}</span></>}/>
            <Group title="Tickets" rows={results.tickets} page="ticketing" render={r=><>
              <span className="gresult-main">{r.passengerName}</span>
              <span className="gresult-sub">#{r.ticketNo} {r.from} to {r.to}</span>
              <span className="gresult-amt">{usd(r.fees)}</span></>}/>
            <Group title="Bookings" rows={results.bookings} page="bookings" render={r=><>
              <span className="gresult-main">{r.passengerName}</span>
              <span className="gresult-sub">{r.bookingId} {r.from} to {r.to}, {r.seatClass}</span>
              <span className="gresult-amt">{usd(r.total)}</span></>}/>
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
