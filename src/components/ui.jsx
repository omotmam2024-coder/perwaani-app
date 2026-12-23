import { useEffect, useRef, useState } from "react";
import { OWED_EPS, calcBal, calcPaid, money, payStateOf, usd } from "../lib/format";
import { useDialog } from "../lib/hooks";


/* ══════════════════════════════════════════════
   ICONS  (decorative: hidden from screen readers)
══════════════════════════════════════════════ */
export const Icon = ({ name, size=20 }) => {
  const p = { width:size, height:size, viewBox:"0 0 24 24", fill:"none", stroke:"currentColor", strokeWidth:2, strokeLinecap:"round", strokeLinejoin:"round", "aria-hidden":true, focusable:"false" };
  const icons = {
    dashboard:<svg {...p}><rect x="3" y="3" width="7" height="9"/><rect x="14" y="3" width="7" height="5"/><rect x="14" y="12" width="7" height="9"/><rect x="3" y="16" width="7" height="5"/></svg>,
    cargo:<svg {...p}><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>,
    ticket:<svg {...p}><path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v2z"/><line x1="9" y1="5" x2="9" y2="19" strokeDasharray="2 2"/></svg>,
    booking:<svg {...p}><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>,
    invoice:<svg {...p}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>,
    report:<svg {...p}><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>,
    plus:<svg {...p}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
    trash:<svg {...p}><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>,
    search:<svg {...p}><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>,
    close:<svg {...p}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>,
    plane:<svg {...p}><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>,
    edit:<svg {...p}><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>,
    menu:<svg {...p}><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="18" x2="21" y2="18"/></svg>,
    print:<svg {...p}><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>,
    check:<svg {...p} strokeWidth={2.5}><polyline points="20 6 9 17 4 12"/></svg>,
    alert:<svg {...p}><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>,
    info:<svg {...p}><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>,
    message:<svg {...p}><path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z"/></svg>,
    logout:<svg {...p}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>,
    key:<svg {...p}><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3"/><path d="m16 7 3 3"/></svg>,
    history:<svg {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/><polyline points="12 7 12 12 15 14"/></svg>,
    users:<svg {...p}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
    transfer:<svg {...p}><path d="M17 3l4 4-4 4"/><path d="M3 7h18"/><path d="M7 21l-4-4 4-4"/><path d="M21 17H3"/></svg>,
    sun:<svg {...p}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>,
    moon:<svg {...p}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>,
  };
  return icons[name] || null;
};


const FIRST_FIELD = ".drawer-body input:not([readonly]):not(:disabled), .drawer-body select:not(:disabled)";
export function Drawer({ title, onClose, footer, focus = FIRST_FIELD, children }) {
  // Once something has been typed, Esc, the X or a click outside asks before
  // throwing it away. The form's own Cancel button closes straight away.
  const typed = useRef(false);
  const [asking, setAsking] = useState(false);
  const leave = () => { if (asking) return; if (typed.current) setAsking(true); else onClose(); };
  const ref = useDialog(leave, focus);
  return (
    <div className="scrim" onMouseDown={e => e.target === e.currentTarget && leave()}>
      {asking && <ConfirmModal title="Discard what you typed?" message="This form hasn't been saved." confirmLabel="Discard" cancelLabel="Keep editing" onConfirm={onClose} onCancel={() => setAsking(false)}/>}
      <div className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" ref={ref}>
        <div className="drawer-head">
          <h2 className="drawer-title" id="drawer-title">{title}</h2>
          <button type="button" className="icon-btn" onClick={leave} aria-label="Close"><Icon name="close" size={18}/></button>
        </div>
        <div className="drawer-body" onInput={() => { typed.current = true; }}>{children}</div>
        <div className="drawer-foot">{footer}</div>
      </div>
    </div>
  );
}


export function ConfirmModal({ title="Delete this record?", message, confirmLabel="Delete", cancelLabel="Cancel", icon="trash", onConfirm, onCancel }) {
  const ref = useDialog(onCancel, "[data-cancel]");
  return (
    <div className="dialog-scrim" onMouseDown={e => e.target === e.currentTarget && onCancel()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-msg" ref={ref}>
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-msg">{message}</p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel} data-cancel>{cancelLabel}</button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}><Icon name={icon} size={16}/>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}


/* ══════════════════════════════════════════════
   SMALL PIECES
══════════════════════════════════════════════ */
// Names shown in the error summary, so "Required" says which field it means.
export const FIELD_NAMES = {
  receivingDate:"Date received", description:"Item", unitPrice:"Unit price", qty:"Quantity",
  senderName:"Sender name", senderContact:"Sender phone", receiverName:"Receiver name", receiverContact:"Receiver phone",
  amount:"Amount", amountPaid:"Amount paid", date:"Date", passengerName:"Passenger name", phone:"Phone",
  from:"From", to:"To", weightKg:"Baggage", fees:"Fee", departureTime:"Departure", arrivalTime:"Arrival",
  bookingDate:"Booking date", luggageKg:"Luggage", fare:"Fare", taxes:"Taxes", departureDate:"Departure date",
  full_name:"Full name", email:"Email address", password:"Password",
  senderPhone:"Sender phone", senderOffice:"Sending office", receiverPhone:"Receiver phone", receiverOffice:"Collects at",
  amountSent:"Amount sent", rate:"Rate", payoutAmount:"Receiver collects",
};

export function ErrorSummary({ errors }) {
  const list = Object.entries(errors).filter(([, msg]) => msg);
  if (!list.length) return null;
  return (
    <div className="error-summary" role="alert">
      <strong>Fix {list.length === 1 ? "this" : `these ${list.length}`} before saving</strong>
      <ul>{list.map(([k, msg]) => <li key={k}>{FIELD_NAMES[k] || k}: {msg.charAt(0).toLowerCase() + msg.slice(1)}</li>)}</ul>
    </div>
  );
}


export function Field({ id, label, required, error, hint, span, children }) {
  return (
    <div className={`field${span ? " span-2" : ""}`}>
      <label className="field-label" htmlFor={id}>{label}{required && <span className="req" aria-hidden="true">*</span>}</label>
      {children}
      {error ? <span className="field-error" id={`${id}-err`}>{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}

// shared props for an input or select inside <Field>
export const ctl = (id, error, kind="input") => ({
  id, className: `${kind}${error ? " invalid" : ""}`,
  "aria-invalid": error ? true : undefined,
  "aria-describedby": error ? `${id}-err` : undefined,
});


export const TagId = ({ children }) => <span className="tag-id">{children}</span>;

export const Route = ({ from, to, icon="plane" }) => (
  <span className="route" aria-label={`${from || "unknown"} to ${to || "unknown"}`}>
    <span className="route-stop">{from || "—"}</span>
    <span className="route-line"><Icon name={icon} size={13}/></span>
    <span className="route-stop">{to || "—"}</span>
  </span>
);


export const STATUS_TONE = { paid:"paid", confirmed:"paid", delivered:"paid", pending:"partial", partial:"partial", unpaid:"owed", cancelled:"owed", booked:"info" };

export const StatusPill = ({ status }) => <span className={`pill ${STATUS_TONE[(status||"").toLowerCase()] || "neutral"}`}>{status || "—"}</span>;


export const Toast = ({ msg, type, onClose }) => {
  useEffect(()=>{ const t=setTimeout(onClose, type==="error"?6000:3500); return ()=>clearTimeout(t); },[onClose,type]);
  const icon = type==="error" ? "alert" : type==="info" ? "info" : "check";
  return <div className={`toast ${type}`} role={type==="error"?"alert":"status"}><Icon name={icon} size={18}/><span>{msg}</span></div>;
};


export function PageHead({ title, meta, children }) {
  return (
    <div className="page-head">
      <div>
        <h1 className="page-heading">{title}</h1>
        {meta && <p className="page-meta">{meta}</p>}
      </div>
      {children && <div className="toolbar">{children}</div>}
    </div>
  );
}


export function RegisterTools({ search, setSearch, placeholder, owedOnly, setOwedOnly, onNew, newLabel, canCreate }) {
  return (
    <>
      <div className="segmented" role="group" aria-label="Payment filter">
        <button type="button" aria-pressed={!owedOnly} onClick={()=>setOwedOnly(false)}>All</button>
        <button type="button" aria-pressed={owedOnly} onClick={()=>setOwedOnly(true)}>Owes a balance</button>
      </div>
      <div className="search-field">
        <Icon name="search" size={16}/>
        <input className="input" type="search" placeholder={placeholder} aria-label={placeholder} value={search} onChange={e=>setSearch(e.target.value)}/>
      </div>
      {onNew && <button type="button" className="btn btn-primary" onClick={onNew} disabled={!canCreate} title={canCreate?undefined:"Your role can't create records"}>
        <Icon name="plus" size={16}/>{newLabel}
      </button>}
    </>
  );
}


export function RegisterEmpty({ icon, filtered, title, body, action }) {
  return (
    <div className="panel">
      <div className="empty">
        <Icon name={icon} size={44}/>
        {filtered
          ? <><h3>Nothing matches</h3><p>Try a different name, or switch the filter back to All.</p></>
          : <><h3>{title}</h3><p>{body}</p>{action}</>}
      </div>
    </div>
  );
}


// Phones hide the table footer (its columns are folded away), so the totals sit under the list.
export const PhoneTotals = ({ label, billed, paid, owed, owes }) => (
  <dl className="phone-totals">
    <div><dt>{label}</dt><dd>{billed}</dd></div>
    <div><dt>Paid</dt><dd>{paid}</dd></div>
    <div><dt>Owed</dt><dd className={owes ? "owed" : undefined}>{owed}</dd></div>
  </dl>
);


export function RowActions({ label, onPrint, onMessage, onEdit, onDelete, can }) {
  return (
    <div className="row-actions">
      {onPrint && <button type="button" className="icon-btn" onClick={onPrint} aria-label={`Print ${label}`} title="Print"><Icon name="print" size={16}/></button>}
      {onMessage && <button type="button" className="icon-btn" onClick={onMessage} aria-label={`WhatsApp about ${label}`} title="WhatsApp"><Icon name="message" size={16}/></button>}
      <button type="button" className="icon-btn" onClick={onEdit} disabled={!can("edit")} aria-label={`Edit ${label}`} title="Edit"><Icon name="edit" size={16}/></button>
      {onDelete && <button type="button" className="icon-btn danger" onClick={onDelete} disabled={!can("delete")} aria-label={`Delete ${label}`} title="Delete"><Icon name="trash" size={16}/></button>}
    </div>
  );
}


export function PaySummary({ cur, amount, amountPaid }) {
  if (amount === "" || amount == null || Number(amount) === 0) return <div className="pay-summary"/>;
  const bal = calcBal(amount, amountPaid);
  const show = n => cur === "$" ? usd(n) : money(cur, n);
  return (
    <div className="pay-summary" aria-live="polite">
      <span>Paid <b>{show(calcPaid(amount, amountPaid))}</b></span>
      <span>Balance <b className={bal > OWED_EPS ? "owed" : ""}>{show(bal)}</b></span>
      <StatusPill status={payStateOf(amount, amountPaid)}/>
    </div>
  );
}


export function SaveButton({ saving, label, form }) {
  return (
    <button type="submit" form={form} className="btn btn-primary" disabled={saving}>
      {saving ? <span className="spinner" aria-hidden="true"/> : <Icon name="check" size={16}/>}
      {saving ? "Saving…" : label}
    </button>
  );
}
