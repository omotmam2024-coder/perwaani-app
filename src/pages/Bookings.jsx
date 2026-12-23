import { useState } from "react";
import { ConfirmModal, Drawer, ErrorSummary, Field, Icon, PageHead, PaySummary, PhoneTotals, RegisterEmpty, RegisterTools, Route, RowActions, SaveButton, StatusPill, TagId, ctl } from "../components/ui";
import { MessagePanel } from "../components/MessagePanel";
import { OWED_EPS, calcBal, calcPaid, fmt, niceDate, today, uid, usd } from "../lib/format";
import { counted, fromDB, isCancelled, saveRecord, ticketForBooking, toDB } from "../lib/records";
import { collapseRow, useRowFlash } from "../lib/motion";
import { sb } from "../lib/supabase";
import { V, blockSci, paidRule } from "../lib/validate";
import { buildTicketHTML, printInNewWindow } from "../print/print";


/* ══════════════════════════════════════════════
   BOOKINGS
══════════════════════════════════════════════ */
const addUp=(a,b)=>Math.round(((parseFloat(a)||0)+(parseFloat(b)||0))*100)/100;

export function Bookings({ data, setData, tickets, setTickets, openId, toast, can }) {
  // openId: a booking to open straight away (Edit on its ticket)
  const opened=openId&&can("edit")?data.find(r=>r.id===openId):null;
  const [showForm,setShowForm]=useState(!!opened),[search,setSearch]=useState(""),[editing,setEditing]=useState(opened?opened.id:null),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const flash=useRowFlash();
  const [owedOnly,setOwedOnly]=useState(false);
  const [messaging,setMessaging]=useState(null);   // "all", or the id of one booking
  const person=r=>({id:r.id,name:r.passengerName,phone:r.phone,note:r.bookingId,booking:r.bookingId,from:r.from,to:r.to,date:r.departureDate||""});
  const emptyForm={bookingDate:today(),passengerName:"",phone:"",idPassport:"",from:"",to:"",flightNo:"",departureDate:"",departureTime:"",checkInTime:"",arrivalTime:"",remarks:"",seatClass:"Economy",luggageKg:"",fare:"",taxes:"",total:0,status:"Booked",amountPaid:""};
  const [form,setForm]=useState(opened||emptyForm),[errors,setErrors]=useState({});
  const set=(k,v)=>setForm(f=>{const nf={...f,[k]:v};if(k==="fare"||k==="taxes")nf.total=addUp(nf.fare,nf.taxes);return nf;});
  const validate = () => {
    const e = V.run([
      ["bookingDate",   () => V.date(form.bookingDate)],
      ["passengerName", () => V.required(form.passengerName), () => V.minLen(form.passengerName, 2)],
      ["phone",         () => V.phone(form.phone)],
      ["from",          () => V.required(form.from)],
      ["to",            () => V.required(form.to), () => V.notSameRoute(form.from, form.to)],
      ["luggageKg",     () => V.nonNegNum(form.luggageKg)],
      ["fare",          () => V.positiveNum(form.fare)],
      ["taxes",         () => V.nonNegNum(form.taxes)],
      ["amountPaid",    () => paidRule(form.amountPaid, form.total)],
    ]);
    // A new booking can't depart in the past; an existing one may already have flown.
    if (form.departureDate && !editing) {
      const past = V.dateNotPast(form.departureDate);
      if (past) e.departureDate = past;
    }
    if (form.bookingDate && form.departureDate && !e.departureDate) {
      const order = V.dateOrder(form.bookingDate, form.departureDate, "the booking date");
      if (order) e.departureDate = order;
    }
    if (form.checkInTime && form.departureTime && form.checkInTime >= form.departureTime)
      e.departureTime = "Departure must be after check-in";
    if (form.departureTime && form.arrivalTime && form.arrivalTime <= form.departureTime)
      e.arrivalTime = "Arrival must be after departure";
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const getNextBookingId = () => {
    if (!data.length) return "BKG-0001";
    const maxSeq = Math.max(...data.map(r => { const m = (r.bookingId || "").match(/BKG-(\d+)/); return m ? parseInt(m[1], 10) : 0; }));
    return `BKG-${String(maxSeq + 1).padStart(4, "0")}`;
  };
  const close=()=>{setShowForm(false);setEditing(null);setErrors({});};
  const ticketOf=id=>tickets.find(t=>t.fromBooking===id);
  // The database issues or updates the ticket as the booking is saved; fetch it for the screen.
  const syncTicket=async id=>{
    const ticket=await ticketForBooking(id);
    if(ticket)setTickets(list=>list.some(t=>t.id===ticket.id)?list.map(t=>t.id===ticket.id?ticket:t):[ticket,...list]);
    return ticket;
  };
  const submit=async(ev)=>{
    ev && ev.preventDefault();
    if(!validate()) return;
    setSaving(true);
    try{
      const total=addUp(form.fare,form.taxes);
      // The database assigns the booking ID and issues the ticket
      const row=fromDB.bookings(await saveRecord("bookings",toDB.bookings({...form,total}),{editing:!!editing,updatedAt:form.updatedAt}));
      setData(d=>d.some(r=>r.id===row.id)?d.map(r=>r.id===row.id?row:r):[row,...d]);
      const ticket=await syncTicket(row.id);
      if(editing)toast(`Booking ${row.bookingId}${ticket?` and ticket #${ticket.ticketNo}`:""} updated`,"success");
      else if(ticket)toast(`Booking ${row.bookingId} created, ticket #${ticket.ticketNo} issued`,"success");
      else toast(`Booking ${row.bookingId} is saved, but its ticket couldn't be shown. Reload the page to see it.`,"info");
      flash(row.id);
      close();setForm(emptyForm);
    }catch(e){toast("Couldn't save: "+e.message,"error");}
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("bookings",id);
      await collapseRow(id);
      setData(d=>d.filter(r=>r.id!==id));
      setTickets(list=>list.filter(t=>t.fromBooking!==id));
      toast("Booking deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  const openNew=()=>{setForm({...emptyForm,id:uid("B")});setEditing(null);setErrors({});setShowForm(true);};
  const openEdit=r=>{setForm(r);setEditing(r.id);setErrors({});setShowForm(true);};
  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.passengerName,r.bookingId,ticketOf(r.id)?.ticketNo,r.phone,r.from,r.to,r.flightNo].some(v=>String(v??"").toLowerCase().includes(q))&&(!owedOnly||!isCancelled(r)&&calcBal(r.total,r.amountPaid)>OWED_EPS));
  const live=counted(filtered);
  const totalRev=live.reduce((s,r)=>s+Number(r.total||0),0);
  const totalPaid=live.reduce((s,r)=>s+calcPaid(r.total,r.amountPaid),0),totalBal=live.reduce((s,r)=>s+calcBal(r.total,r.amountPaid),0);
  const allOwed=counted(data).reduce((s,r)=>s+calcBal(r.total,r.amountPaid),0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal title="Delete this booking?" message={ticketOf(confirmDelete)?`Its ticket #${ticketOf(confirmDelete).ticketNo} will be deleted too. This can't be undone.`:"The booking will be removed from the register. This can't be undone."} onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      {messaging&&(()=>{const r=data.find(x=>x.id===messaging);return <MessagePanel kind="flight" one={!!r} people={r?[person(r)]:counted(data).map(person)}
        start={r?{date:r.departureDate||"",time:r.departureTime||"",checkIn:r.checkInTime||""}:undefined} onClose={()=>setMessaging(null)}/>;})()}
      <PageHead title="Bookings" meta={<><strong>{data.length}</strong> {data.length===1?"booking":"bookings"}, <strong>{usd(allOwed)}</strong> still owed</>}>
        <RegisterTools search={search} setSearch={setSearch} placeholder="Search passenger, booking, ticket or city" owedOnly={owedOnly} setOwedOnly={setOwedOnly} onNew={openNew} newLabel="New booking" canCreate={can("create")}/>
        {can("create")&&data.length>0&&<button type="button" className="btn btn-secondary" onClick={()=>setMessaging("all")}><Icon name="message" size={16}/>Message passengers</button>}
      </PageHead>

      {filtered.length===0 ? (
        <RegisterEmpty icon="booking" filtered={data.length>0} title="No bookings yet" body="Book a flight for a passenger. Their ticket is issued automatically."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16}/>New booking</button>}/>
      ) : (
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th className="c-ph">Booking</th><th>Passenger</th><th className="c-ph">Route</th><th className="c-lo">Class</th><th className="c-ph">Departs</th><th className="r c-lo">Fare</th><th className="r c-lo">Taxes</th><th className="r c-ph">Total (USD)</th><th className="r c-ph">Paid</th><th className="r">Balance<span className="s-ph"> (USD)</span></th><th className="c-ph">Status</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const off=isCancelled(r),bal=off?0:calcBal(r.total,r.amountPaid),ticket=ticketOf(r.id);return(
            <tr key={r.id} data-row={r.id}>
              <td className="c-ph"><TagId>{r.bookingId||"—"}</TagId>{ticket&&<div className="who-sub">Ticket #{ticket.ticketNo}</div>}</td>
              <td><div className="who">{r.passengerName||"—"}</div><div className="who-sub">{r.phone}</div>
                <div className="s-ph"><div className="who-sub">{r.from||"—"} to {r.to||"—"}{r.seatClass?`, ${r.seatClass.toLowerCase()}`:""}</div><div className="who-sub">{niceDate(r.departureDate)}{r.departureTime?`, ${r.departureTime}`:""}</div><div className="tag-row"><TagId>{r.bookingId||"—"}</TagId><StatusPill status={r.status}/>{ticket&&<span className="who-sub">Ticket #{ticket.ticketNo}</span>}</div></div></td>
              <td className="c-ph"><Route from={r.from} to={r.to}/>{r.seatClass&&<div className="who-sub s-lo">{r.seatClass}</div>}</td>
              <td className="c-lo">{r.seatClass||"—"}</td>
              <td className="date c-ph">{niceDate(r.departureDate)}{r.departureTime&&<div className="who-sub">{r.departureTime}</div>}</td>
              <td className="r amt c-lo">{fmt(r.fare)}</td>
              <td className="r amt c-lo">{fmt(r.taxes)}</td>
              <td className="r amt c-ph" style={{fontWeight:600}}>{fmt(r.total)}{Number(r.taxes)>0&&<div className="who-sub s-lo">incl. {fmt(r.taxes)} tax</div>}</td>
              <td className="r amt c-ph">{fmt(calcPaid(r.total,r.amountPaid))}</td>
              <td className={`r amt ${bal>OWED_EPS?"owed":"settled"}`}>{bal>OWED_EPS?fmt(bal):off?"Cancelled":"Paid"}<div className="who-sub s-ph">{bal>OWED_EPS?"of ":""}{fmt(r.total)}</div></td>
              <td className="c-ph"><StatusPill status={r.status}/></td>
              <td><RowActions label={`booking ${r.bookingId}`} onPrint={ticket?()=>printInNewWindow(buildTicketHTML(ticket)):undefined} onMessage={can("create")&&!off?()=>setMessaging(r.id):undefined} onEdit={()=>openEdit(r)} onDelete={()=>setConfirmDelete(r.id)} can={can}/></td>
            </tr>);})}</tbody>
          <tfoot><tr><td colSpan={3}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</td><td className="c-lo"/><td/><td className="c-lo" colSpan={2}/><td className="r">{fmt(totalRev)}</td><td className="r">{fmt(totalPaid)}</td><td className="r" style={totalBal>OWED_EPS?{color:"var(--owed)"}:undefined}>{fmt(totalBal)}</td><td colSpan={2}/></tr></tfoot>
        </table></div>
        <PhoneTotals label={filtered.length!==data.length?`Total of ${filtered.length} shown`:"Total"} billed={usd(totalRev)} paid={usd(totalPaid)} owed={usd(totalBal)} owes={totalBal>OWED_EPS}/></div>
      )}

      {showForm&&(
        <Drawer title={editing?`Edit booking ${form.bookingId||""}`:"New booking"} onClose={close}
          footer={<><PaySummary cur="$" amount={form.total} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label={editing?"Save changes":"Book and issue ticket"} form="booking-form"/></>}>
          <form id="booking-form" onSubmit={submit} noValidate>
            <ErrorSummary errors={errors}/>
            <fieldset className="fieldset"><legend>Passenger</legend><div className="fields">
              <Field id="b-id" label="Booking ID" hint={editing?undefined:"Confirmed when saved; it can change if someone else saves first"}><input {...ctl("b-id")} value={editing?form.bookingId||"":getNextBookingId()} readOnly/></Field>
              <Field id="b-date" label="Booking date" required error={errors.bookingDate}><input {...ctl("b-date",errors.bookingDate)} type="date" {...f("bookingDate")}/></Field>
              <Field id="b-name" label="Passenger name" required error={errors.passengerName}><input {...ctl("b-name",errors.passengerName)} list="customer-names" autoComplete="off" {...f("passengerName")}/></Field>
              <Field id="b-phone" label="Phone" error={errors.phone}><input {...ctl("b-phone",errors.phone)} type="tel" {...f("phone")}/></Field>
              <Field id="b-passport" label="ID or passport number" span><input {...ctl("b-passport")} {...f("idPassport")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Flight</legend><div className="fields">
              <Field id="b-from" label="From" required error={errors.from}><input {...ctl("b-from",errors.from)} placeholder="Juba" {...f("from")}/></Field>
              <Field id="b-to" label="To" required error={errors.to}><input {...ctl("b-to",errors.to)} {...f("to")}/></Field>
              <Field id="b-flight" label="Flight number"><input {...ctl("b-flight")} {...f("flightNo")}/></Field>
              <Field id="b-class" label="Seat class"><select {...ctl("b-class",null,"select")} {...f("seatClass")}>{["Economy","Business","First Class"].map(o=><option key={o}>{o}</option>)}</select></Field>
              <Field id="b-depdate" label="Departure date" error={errors.departureDate}><input {...ctl("b-depdate",errors.departureDate)} type="date" {...f("departureDate")}/></Field>
              <Field id="b-checkin" label="Check-in"><input {...ctl("b-checkin")} type="time" {...f("checkInTime")}/></Field>
              <Field id="b-deptime" label="Departure time" error={errors.departureTime}><input {...ctl("b-deptime",errors.departureTime)} type="time" {...f("departureTime")}/></Field>
              <Field id="b-arr" label="Arrival" error={errors.arrivalTime}><input {...ctl("b-arr",errors.arrivalTime)} type="time" {...f("arrivalTime")}/></Field>
              <Field id="b-kg" label="Luggage (kg)" error={errors.luggageKg}><input {...ctl("b-kg",errors.luggageKg)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("luggageKg")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Fare and payment</legend><div className="fields">
              <Field id="b-fare" label="Fare (USD)" required error={errors.fare}><input {...ctl("b-fare",errors.fare)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("fare")}/></Field>
              <Field id="b-tax" label="Taxes (USD)" error={errors.taxes}><input {...ctl("b-tax",errors.taxes)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("taxes")}/></Field>
              <Field id="b-total" label="Total (USD)" hint="Fare plus taxes"><input {...ctl("b-total")} value={fmt(form.total)} readOnly/></Field>
              <Field id="b-paid" label="Amount paid (USD)" error={errors.amountPaid} hint="Leave blank if paid in full"><input {...ctl("b-paid",errors.amountPaid)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountPaid")}/></Field>
              <Field id="b-remarks" label="Remarks"><input {...ctl("b-remarks")} {...f("remarks")}/></Field>
              <Field id="b-status" label="Status"><select {...ctl("b-status",null,"select")} {...f("status")}>{["Booked","Confirmed","Cancelled","Pending"].map(o=><option key={o}>{o}</option>)}</select></Field>
            </div></fieldset>
          </form>
        </Drawer>
      )}
    </div>
  );
}
