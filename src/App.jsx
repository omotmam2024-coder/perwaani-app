import { useState, useEffect, useCallback, useRef } from "react";
import {
  OFFICES, CURRENCIES, CURRENCY_NAMES, TRANSFER_STATUSES, statusLabel, calcPayout, nextTransferRef, makePickupCode,
  transferFromDB, transferToDB, totalDue, owedOf, paidByCustomer, summarizeTransfers,
  TRANSFER_COLUMNS, isKeptRecord,
} from "./transfers";

const SUPABASE_URL = "https://gyxyivbxrheyoisermei.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd5eHlpdmJ4cmhleW9pc2VybWVpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAwNTgxNzcsImV4cCI6MjA5NTYzNDE3N30.Tb_ExY6Uua2oVXwE_tl2GpI9phu1nS9RiZlYKOd5n1g";

// Every database request is made as the signed-in user, never with the anon key
// alone, so the database's row-level security can enforce each user's role.
// (The anon key is public: it ships inside this bundle.)
const NOT_ALLOWED = "Your account isn't allowed to do this. Ask an administrator to check your role.";
const NOT_CHANGED = "Nothing was changed. Your role may not allow it, or the record was already removed. Reload the page to see the latest records.";

class SessionExpired extends Error {}
function userToken() {
  const token = getSession()?.token;
  if (!token) { clearSession(); window.location.reload(); throw new SessionExpired("Signed out"); }
  return token;
}
function sbHeaders(extra) {
  return {
    "Content-Type": "application/json",
    "apikey": SUPABASE_KEY,
    "Authorization": `Bearer ${userToken()}`,
    ...extra,
  };
}
// Turn a failed response into a readable error; an expired session sends the user back to sign-in.
async function sbFail(res) {
  const text = await res.text();
  if (text.includes("JWT expired") || text.includes("PGRST303")) { clearSession(); window.location.reload(); throw new SessionExpired("Session expired"); }
  if (res.status === 401 || res.status === 403 || text.includes("42501") || text.includes("row-level security")) throw new Error(NOT_ALLOWED);
  // PostgREST replies with JSON ({ code, message, details }); show the message, not the raw reply
  let message = text;
  try { const body = JSON.parse(text); message = [body.message, body.details].filter(Boolean).join(" ") || text; } catch { /* not JSON */ }
  throw new Error(message);
}
// With row-level security, a blocked update or delete succeeds with zero rows. Treat that as a failure.
async function changedRows(res) {
  if (!res.ok) await sbFail(res);
  const rows = await res.json();
  if (Array.isArray(rows) && rows.length === 0) throw new Error(NOT_CHANGED);
  return rows;
}
const byId = id => `id=eq.${encodeURIComponent(id)}`;
// PostgREST answers at most 1000 rows per request; registers are read page by page.
const PAGE_SIZE = 1000;
// Characters that have a meaning inside a PostgREST or=(...) filter. A search for
// "Deng, Juba" would otherwise break the query and find nothing.
const searchTerm = q => q.replace(/[,()"\\*:]/g, " ").replace(/\s+/g, " ").trim();

const sb = {
  // columns: which columns to read (default all). A table may hide some, as
  // transfers hides the pickup code.
  async select(table, search = "", columns = "") {
    // id breaks ties between rows saved in the same instant, so pages never overlap or skip
    let url = `${SUPABASE_URL}/rest/v1/${table}?order=created_at.desc,id.desc${columns ? `&select=${columns}` : ""}`;
    search = searchTerm(search);
    if (search) {
      const cols = {
        cargo:    ["sender_name","receiver_name"],
        tickets:  ["passenger_name"],
        bookings: ["passenger_name"],
      }[table] || [];
      if (cols.length) url += `&or=(${cols.map(c=>`${c}.ilike.*${encodeURIComponent(search)}*`).join(",")})`;
    }
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const res = await fetch(url, { headers: sbHeaders({ "Range-Unit":"items", "Range":`${from}-${from + PAGE_SIZE - 1}` }) });
      if (!res.ok) await sbFail(res);
      const page = await res.json();
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  },
  async insert(table, row, columns = "") {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${columns ? `?select=${columns}` : ""}`, { method:"POST", headers:sbHeaders({ "Prefer":"return=representation" }), body:JSON.stringify(row) });
    if (!res.ok) await sbFail(res);
    return res.json();
  },
  async update(table, id, row, columns = "") {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${byId(id)}${columns ? `&select=${columns}` : ""}`, { method:"PATCH", headers:sbHeaders({ "Prefer":"return=representation" }), body:JSON.stringify(row) });
    return changedRows(res);
  },
  // Call a database function (POST /rpc/<fn>) as the signed-in user.
  async rpc(fn, args) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method:"POST", headers:sbHeaders(), body:JSON.stringify(args) });
    if (!res.ok) await sbFail(res);
    return res.json();
  },
  async remove(table, id) {
    // Only the id comes back: enough to confirm a row was removed, and readable
    // on every table.
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${byId(id)}&select=id`, { method:"DELETE", headers:sbHeaders({ "Prefer":"return=representation" }) });
    return changedRows(res);
  },
};

/* ══════════════════════════════════════════════
   AUTH HELPERS  (Supabase Auth REST API)
══════════════════════════════════════════════ */
const auth = {
  async signIn(email, password) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": SUPABASE_KEY },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error_description || data.msg || "Login failed");
    return data; // { access_token, user, ... }
  },
  async signOut(token) {
    await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: "POST",
      headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` },
    });
  },
  async getUser(token) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return res.json();
  },
};

function getSession() {
  try { return JSON.parse(localStorage.getItem("pw_session") || "null"); } catch { return null; }
}
function saveSession(s) { localStorage.setItem("pw_session", JSON.stringify(s)); }
function clearSession() { localStorage.removeItem("pw_session"); }

// FIX BUG-05: refreshSession no longer calls window.location.reload().
// It saves the new session and dispatches a custom event so App can
// update React state without a full page reload (preserving form state).
async function refreshSession() {
  const s = getSession();
  if (!s?.refreshToken) { clearSession(); window.location.reload(); return; }
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "Content-Type":"application/json", "apikey": SUPABASE_KEY },
      body: JSON.stringify({ refresh_token: s.refreshToken }),
    });
    if (!res.ok) { clearSession(); window.location.reload(); return; }
    const data = await res.json();
    const expiresAt = Date.now() + ((data.expires_in || 3600) * 1000);
    const newSession = { ...s, token: data.access_token, refreshToken: data.refresh_token, expiresAt };
    saveSession(newSession);
    // Notify React without a page reload
    window.dispatchEvent(new CustomEvent("pw-session-refreshed", { detail: newSession }));
  } catch { clearSession(); window.location.reload(); }
}


const fromDB = {
  cargo: r => ({ id:r.id, receivingDate:r.receiving_date, description:r.description, unitKg:r.unit_kg, unitPrice:r.unit_price, qty:r.qty, senderName:r.sender_name, senderLocation:r.sender_location, senderContact:r.sender_contact, receiverName:r.receiver_name, receiverLocation:r.receiver_location, receiverContact:r.receiver_contact, paymentMethod:r.payment_method, amount:r.amount, amountPaid:r.amount_paid }),
  tickets: r => ({ id:r.id, ticketNo:r.ticket_no, date:r.date, passengerName:r.passenger_name, phone:r.phone, fees:r.fees, weightKg:r.weight_kg, checkInTime:r.check_in_time, departureTime:r.departure_time, arrivalTime:r.arrival_time, from:r.from_location, to:r.to_location, flightNo:r.flight_no, paymentStatus:r.payment_status, remarks:r.remarks, amountPaid:r.amount_paid }),
  bookings: r => ({ id:r.id, bookingId:r.booking_id, bookingDate:r.booking_date, passengerName:r.passenger_name, phone:r.phone, idPassport:r.id_passport, from:r.from_location, to:r.to_location, flightNo:r.flight_no, departureDate:r.departure_date, departureTime:r.departure_time, seatClass:r.seat_class, luggageKg:r.luggage_kg, fare:r.fare, taxes:r.taxes, total:r.total, status:r.status, amountPaid:r.amount_paid }),
};
const toDB = {
  cargo: r => ({ id:r.id, receiving_date:r.receivingDate||null, description:r.description, unit_kg:r.unitKg, unit_price:Number(r.unitPrice)||0, qty:Number(r.qty)||0, spec:r.spec||"", sender_name:r.senderName, sender_location:r.senderLocation, sender_contact:r.senderContact, receiver_name:r.receiverName, receiver_location:r.receiverLocation, receiver_contact:r.receiverContact, payment_method:r.paymentMethod, amount:Number(r.amount)||0, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.amount)||0):(Number(r.amountPaid)||0) }),
  tickets: r => ({ id:r.id, ticket_no:Number(r.ticketNo), date:r.date||null, passenger_name:r.passengerName, phone:r.phone, fees:Number(r.fees)||0, weight_kg:r.weightKg, check_in_time:r.checkInTime, departure_time:r.departureTime, arrival_time:r.arrivalTime, from_location:r.from, to_location:r.to, flight_no:r.flightNo, payment_status:r.paymentStatus, remarks:r.remarks, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.fees)||0):(Number(r.amountPaid)||0) }),
  bookings: r => ({ id:r.id, booking_id:r.bookingId, booking_date:r.bookingDate||null, passenger_name:r.passengerName, phone:r.phone, id_passport:r.idPassport, from_location:r.from, to_location:r.to, flight_no:r.flightNo, departure_date:r.departureDate||null, departure_time:r.departureTime, seat_class:r.seatClass, luggage_kg:r.luggageKg, fare:Number(r.fare)||0, taxes:Number(r.taxes)||0, total:Number(r.total)||0, status:r.status, amount_paid:(r.amountPaid===""||r.amountPaid==null)?(Number(r.total)||0):(Number(r.amountPaid)||0) }),
};

const fmt   = n => Number(n||0).toLocaleString("en-US");
// partial-payment helpers (blank amountPaid = paid in full)
const calcPaid=(amount,amountPaid)=>(amountPaid===""||amountPaid==null)?Number(amount||0):Number(amountPaid||0);
const calcBal=(amount,amountPaid)=>Number(amount||0)-calcPaid(amount,amountPaid);
// save helper: if the amount_paid column isn't migrated yet, retry without it
async function saveWithPaid(method,table,id,payload,toast){
  try{return method==="insert"?await sb.insert(table,payload):await sb.update(table,id,payload);}
  catch(e){if(String(e.message||"").includes("amount_paid")){const {amount_paid,...rest}=payload;if(toast)toast("Saved — run the amount_paid migration to store partial payments","info");return method==="insert"?await sb.insert(table,rest):await sb.update(table,id,rest);}throw e;}
}
// A value from the row the database returned after an insert (return=representation)
const savedField = (saved, col) => { const r = Array.isArray(saved) ? saved[0] : saved; return r && r[col] != null ? r[col] : null; };
const today = () => new Date().toISOString().slice(0,10);
// FIX BUG-04: uid() is now the canonical ID generator for all records
const uid   = p  => `${p}-${Date.now()}-${Math.floor(Math.random()*1000)}`;

// ══════════════════════════════════════════════════════════════
// SHARED VALIDATION HELPERS
// ══════════════════════════════════════════════════════════════
const V = {
  required:   v => (!v || !String(v).trim()) ? "Required" : null,
  minLen:   (v,n) => (!v || String(v).trim().length < n) ? `Min ${n} characters` : null,
  positiveNum: v => {
    const n = parseFloat(v);
    if (v === "" || v === null || v === undefined) return "Required";
    if (isNaN(n)) return "Must be a number";
    if (n <= 0) return "Must be greater than 0";
    return null;
  },
  nonNegNum: v => {
    const n = parseFloat(v);
    if (v === "" || v === null || v === undefined) return null; // optional field
    if (isNaN(n)) return "Must be a number";
    if (n < 0) return "Cannot be negative";
    return null;
  },
  phone: v => {
    if (!v || !String(v).trim()) return null; // phone is optional
    const cleaned = String(v).replace(/[\s\-().+]/g, "");
    if (!/^\d{7,15}$/.test(cleaned)) return "Enter a valid phone number (7–15 digits)";
    return null;
  },
  email: v => {
    if (!v || !String(v).trim()) return "Required";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim())) return "Enter a valid email address";
    return null;
  },
  date: v => (!v ? "Required" : null),
  notSameRoute: (from, to) => {
    if (!from || !to) return null;
    if (from.trim().toLowerCase() === to.trim().toLowerCase()) return "Origin and destination cannot be the same";
    return null;
  },
  dateNotPast: v => {
    if (!v) return null;
    if (new Date(v) < new Date(today())) return "Date cannot be in the past";
    return null;
  },
  dateOrder: (d1, d2, label) => {
    if (!d1 || !d2) return null;
    if (new Date(d2) < new Date(d1)) return `Must be after ${label}`;
    return null;
  },
  pct: v => {
    const n = parseFloat(v);
    if (v === "" || v === null || v === undefined) return null;
    if (isNaN(n) || n < 0 || n > 100) return "Must be between 0 and 100";
    return null;
  },
  // collect errors: run rules and discard nulls
  run: (rules) => {
    const errors = {};
    for (const [field, ...fns] of rules) {
      for (const fn of fns) {
        const err = fn();
        if (err) { errors[field] = err; break; }
      }
    }
    return errors;
  },
};

// Block e/E/+/- keys in number inputs (prevents scientific notation entry)
const blockSci = e => { if (["e","E","+","-"].includes(e.key)) e.preventDefault(); };

// ── INVOICE NUMBERS ──────────────────────────────────────────────────────────
// Numbers (INV-YYYY-NNNN) come from the database: issue_invoice() in
// supabase/invoices.sql takes the next number and records the invoice in one
// locked step, so two clerks on different computers never get the same one.
const INVOICES_NOT_SET_UP = "Invoice numbering isn't set up yet. An administrator needs to run supabase/invoices.sql in the Supabase SQL editor.";
const isMissingFunction = msg => /PGRST202|42883|Could not find the function|does not exist/.test(msg || "");

function useDebounce(value, delay=350) {
  const [dv, setDv] = useState(value);
  useEffect(() => { const t=setTimeout(()=>setDv(value),delay); return ()=>clearTimeout(t); }, [value,delay]);
  return dv;
}

// RESPONSIVE FIX 1: reactive mobile detection — re-renders on resize
function useIsMobile(breakpoint=768) {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= breakpoint);
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth <= breakpoint);
    window.addEventListener("resize", handler, { passive: true });
    return () => window.removeEventListener("resize", handler);
  }, [breakpoint]);
  return isMobile;
}

// ── THEME HOOK ────────────────────────────────────────────────────────────────
// Light is the designed default; the choice is kept in localStorage and applied
// as data-theme on <html> so the CSS variables in styles.css switch.
function useTheme() {
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem("pw_theme");
    return saved === "dark" ? "dark" : "light";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("pw_theme", theme);
  }, [theme]);

  const toggle = () => setTheme(t => t === "dark" ? "light" : "dark");
  return [theme, toggle];
}

const money = (cur, n) => `${cur} ${fmt(n)}`;
const OWED_EPS = 0.0001;
const payStateOf = (amount, amountPaid) => {
  const bal = calcBal(amount, amountPaid);
  if (bal <= OWED_EPS) return "Paid";
  return calcPaid(amount, amountPaid) <= OWED_EPS ? "Unpaid" : "Partial";
};
// amount paid must be a non-negative number no larger than the amount due
const paidRule = (paid, due) => {
  if (paid === "" || paid == null) return null;
  const nn = V.nonNegNum(paid);
  if (nn) return nn;
  if (Number(paid) > Number(due || 0) + OWED_EPS) return "Cannot be more than the amount due";
  return null;
};

/* ══════════════════════════════════════════════
   PRINT SYSTEM
   Every value from a record goes through esc(): the print window shares this
   site's origin, so unescaped text could run script with access to the session.
══════════════════════════════════════════════ */
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));

// Archivo for the app; Noto Naskh Arabic for the Arabic labels on the transfer receipt
const FONT_HREF = "https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=Noto+Naskh+Arabic:wght@500;700&display=swap";

const PRINT_STYLES = `*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Archivo",Arial,sans-serif;background:#fff;color:#16204a;padding:10mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@page{size:A4;margin:10mm}@media print{body{padding:0}}
.invoice-paper{max-width:820px;margin:0 auto;background:#fff;color:#16204a;padding:8px 4px;font-size:13px}
.inv-header{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;padding-bottom:20px;border-bottom:3px solid #2b3990}
.inv-brand{display:flex;align-items:center;gap:14px}.inv-logo{width:60px;height:68px;object-fit:contain}
.inv-company-name{font-stretch:125%;font-size:22px;font-weight:800;color:#2b3990;letter-spacing:.03em}
.inv-company-sub{font-weight:600;font-size:13px}.inv-address{font-size:12px;line-height:1.6;color:#4a5478}
.inv-meta{text-align:right}.inv-kind{font-size:12px;color:#6b7493}
.inv-no{font-stretch:125%;font-size:24px;font-weight:800;font-variant-numeric:tabular-nums}
.inv-label{font-size:11px;color:#6b7493;margin-top:8px}.inv-val{font-size:13px;font-weight:600}
.inv-bill-grid{display:grid;grid-template-columns:1fr 1fr;gap:20px;padding:20px 0;border-bottom:1px solid #e8ebf2}
.inv-bill-name{font-size:15px;font-weight:700;margin-top:2px}.inv-bill-sub{font-size:12px;color:#4a5478}
.inv-table{width:100%;border-collapse:collapse;margin-top:16px}
.inv-table th{background:#f3f5f9;color:#4a5478;padding:8px 10px;font-size:11px;font-weight:700;text-align:left;border-bottom:1px solid #d8dde8;white-space:nowrap}
.inv-table td{padding:9px 10px;font-size:12px;border-bottom:1px solid #e8ebf2;font-variant-numeric:tabular-nums}
.inv-table tfoot td{border-bottom:none;padding:6px 10px;font-size:13px}
.inv-table tfoot tr.grand td{border-top:2px solid #16204a;font-size:16px;font-weight:800;color:#2b3990;padding-top:12px}
.inv-footer{margin-top:32px;text-align:center;font-size:11px;color:#6b7493;border-top:1px solid #e8ebf2;padding-top:12px;line-height:1.7}
.ticket{max-width:680px;margin:0 auto;border:1px solid #d8dde8;border-radius:10px;overflow:hidden;color:#16204a}
.tk-head{background:#16204a;color:#c9cfe6;padding:16px 22px;display:flex;justify-content:space-between;align-items:center;gap:16px}
.tk-brand{display:flex;align-items:center;gap:12px}.tk-logo{width:44px;height:50px;background:#fff;border-radius:6px;padding:3px;object-fit:contain}
.tk-company{font-stretch:125%;font-weight:800;font-size:18px;color:#fff;letter-spacing:.03em}.tk-sub{font-size:11px}
.tk-kind{font-size:11px;text-align:right}
.tk-tag{display:inline-block;margin-top:4px;background:#fff;color:#16204a;font-weight:800;font-size:18px;padding:2px 12px 2px 14px;border-radius:4px;border-left:5px solid #ffd900;font-variant-numeric:tabular-nums}
.tk-route{display:flex;align-items:center;gap:18px;padding:22px;border-bottom:1px dashed #d8dde8}
.tk-stop-label{font-size:11px;color:#6b7493}.tk-stop{font-stretch:125%;font-weight:800;font-size:28px;text-transform:uppercase;letter-spacing:.03em;line-height:1.1}
.tk-line{flex:1;display:flex;align-items:center;gap:8px;color:#1c8fcb;font-size:18px}.tk-line::before,.tk-line::after{content:"";flex:1;height:2px;background:#1c8fcb;opacity:.5}
.tk-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px 18px;padding:18px 22px}
.tk-cell-label{font-size:11px;color:#6b7493}.tk-cell-val{font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}
.tk-total{display:flex;justify-content:space-between;align-items:center;padding:14px 22px;background:#f3f5f9;border-top:1px solid #d8dde8}
.tk-total-label{font-size:12px;color:#4a5478}.tk-total-val{font-stretch:125%;font-size:22px;font-weight:800;font-variant-numeric:tabular-nums}
.tk-paid{font-size:12px;color:#4a5478;text-align:right}
.tk-foot{padding:10px 22px;font-size:11px;color:#6b7493;text-align:center;border-top:1px solid #e8ebf2;line-height:1.7}
.sf{position:relative;width:780px;margin:24px auto;background:#fff;border:1px solid #d5d9e2;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-family:"Times New Roman",Georgia,serif;color:#1d1d24}
.sf-head{display:flex;gap:18px;padding:22px 26px 6px}
.sf-brand{flex:0 0 120px;text-align:center}
.sf-logo{width:110px;height:auto;display:block;margin:0 auto}
.sf-no{font-weight:700;font-size:20px;margin-top:6px}
.sf-no span{color:#c8553d;font-family:Archivo,Arial,sans-serif;font-weight:500}
.sf-title{flex:1;text-align:center}
.sf-company{font-family:Archivo,"Arial Black",Arial,sans-serif;font-stretch:112%;font-weight:900;font-size:26px;line-height:1.15;color:#1f5fbf;letter-spacing:.01em}
.sf-kind-row{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:14px}
.sf-kind{display:flex;gap:26px;align-items:center;border:2px solid #3a3f4a;border-radius:22px;padding:5px 22px;background:linear-gradient(90deg,#fff 0%,#e4e6ea 100%);font-weight:700;font-size:19px}
.sf-kind-ar{font-family:"Noto Naskh Arabic",serif;font-size:19px}
.sf-date{display:flex;align-items:baseline;gap:6px;flex:1;min-width:190px}
.sf-body{position:relative;padding:4px 26px 14px}
.sf-row{display:flex;align-items:baseline;gap:6px;margin-top:11px;font-size:18px}
.sf-en{font-weight:700;white-space:nowrap}
.sf-ar{font-family:"Noto Naskh Arabic",serif;font-weight:700;font-size:16px;white-space:nowrap}
.sf-val{flex:1;min-width:40px;border-bottom:2px dotted #3a3f4a;padding:0 8px 1px;font-family:Archivo,Arial,sans-serif;font-size:16px;font-weight:600;color:#1b2f8a;font-variant-numeric:tabular-nums}
.sf-small{font-size:12px;font-weight:500;color:#4a5478}
.sf-small.sf-owed{color:#c1352b;font-weight:600}
.sf-gap{margin-left:18px}
.sf-code-wrap{font-family:Archivo,Arial,sans-serif;font-size:12px;color:#4a5478;white-space:nowrap;margin:0 6px}
.sf-code{display:inline-block;margin-left:4px;padding:2px 8px;border:2px solid #1d1d24;border-radius:4px;font-size:18px;letter-spacing:.16em;color:#1d1d24}
.sf-stamp{position:absolute;right:60px;top:6px;width:150px;height:150px;border:4px double rgba(200,40,40,.55);border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;transform:rotate(-14deg);color:rgba(200,40,40,.6);font-family:Archivo,Arial,sans-serif;pointer-events:none}
.sf-stamp span{font-size:38px;font-weight:900;letter-spacing:.06em}
.sf-stamp small{font-size:13px;font-weight:700}
.sf-stamp.void{font-size:22px;font-weight:900;letter-spacing:.06em}
.sf-paidout{margin-top:12px;font-family:Archivo,Arial,sans-serif;font-size:13px;font-weight:600;color:#1d7f48}
.sf-foot{display:flex;align-items:center;justify-content:space-around;gap:18px;padding:8px 26px;background:#8b9099;color:#fff;font-family:Archivo,Arial,sans-serif;font-size:14px;font-weight:600}
.sf-phones{line-height:1.25}
.sf-note{padding:7px 26px 9px;font-family:Archivo,Arial,sans-serif;font-size:11px;color:#6b7493;text-align:center}
@media print{.sf{margin:0 auto;border:none}}`;

// The logo in printed pages: an absolute address, because the print window starts empty.
const printLogoUrl = () => `${window.location.origin}${process.env.PUBLIC_URL || ""}/logo.png`;

// content may be HTML or a promise of HTML (for a receipt that needs data
// fetched first). The window opens straight away so pop-up blockers allow it.
// Returns a promise that rejects if the content couldn't be prepared.
function printInNewWindow(content) {
  const win = window.open("","_blank","width=900,height=700");
  if (!win) { alert("Allow pop-ups for this site to print."); return Promise.resolve(); }
  if (typeof content === "string") { writeAndPrint(win, content); return Promise.resolve(); }
  win.document.write(`<!DOCTYPE html><title>Perwaani</title><p style="font:15px sans-serif;padding:24px">Preparing the receipt…</p>`);
  return Promise.resolve(content).then(
    html => writeAndPrint(win, html),
    err => { win.close(); throw err; },
  );
}

function writeAndPrint(win, html) {
  win.document.open();
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Perwaani</title><link rel="stylesheet" href="${FONT_HREF}"><style>${PRINT_STYLES}</style></head><body>${html}</body></html>`);
  win.document.close();
  win.focus();
  // Print once the logo and font have loaded (or failed), so neither is missing from the paper.
  const imgs = [...win.document.images];
  const loaded = Promise.all([
    ...imgs.map(i => i.complete ? null : new Promise(r => { i.onload = i.onerror = r; })),
    win.document.fonts ? win.document.fonts.ready : null,
  ]);
  Promise.race([loaded, new Promise(r => setTimeout(r, 3000))]).then(() => setTimeout(() => win.print(), 200));
}

const COMPANY_ADDRESS = "Juba Airport Road, South Sudan";
const COMPANY_CONTACT = "perwaani2023@gmail.com &nbsp; +211 (0) 920 000 149";

function buildInvoiceHTML(p) {
  const cy = esc(p.currency || "$");
  const lines = p.lines.map((l,i)=>`<tr><td>${i+1}</td><td>${esc(l.desc||"—")}</td><td>${esc(l.date||"—")}</td><td>${esc(l.wt||"—")}</td><td>${cy} ${fmt(l.unitPrice)}</td><td>${esc(l.qty||1)}</td><td style="text-align:right;font-weight:600">${cy} ${fmt(l.amount)}</td></tr>`).join("");
  return `<div class="invoice-paper"><div class="inv-header"><div class="inv-brand"><img class="inv-logo" src="${printLogoUrl()}" alt="Perwaani"><div><div class="inv-company-name">PERWAANI</div><div class="inv-company-sub">General Trading &amp; Investment Co. Ltd</div><div class="inv-address">${COMPANY_ADDRESS}<br>${COMPANY_CONTACT}</div></div></div><div class="inv-meta"><div class="inv-kind">Invoice</div><div class="inv-no">${esc(p.invNo)}</div><div class="inv-label">Date</div><div class="inv-val">${esc(p.invDate)}</div>${p.dueDate?`<div class="inv-label">Due</div><div class="inv-val">${esc(p.dueDate)}</div>`:""}</div></div><div class="inv-bill-grid"><div><div class="inv-label">Bill to</div><div class="inv-bill-name">${esc(p.bill.name||"—")}</div><div class="inv-bill-sub">${esc(p.bill.phone)}</div><div class="inv-bill-sub">${esc(p.bill.route)}</div></div><div><div class="inv-label">Payment</div><div class="inv-bill-sub" style="margin-top:2px">Method: ${esc(p.method||"Cash / Mobile Money")}</div><div class="inv-bill-sub">Reference: ${esc(p.invNo)}</div></div></div><table class="inv-table"><thead><tr><th>#</th><th>Description</th><th>Date</th><th>Wt/kg</th><th>Unit price (${cy})</th><th>Qty</th><th style="text-align:right">Amount (${cy})</th></tr></thead><tbody>${lines}</tbody><tfoot><tr><td colspan="6" style="text-align:right;color:#4a5478">Subtotal</td><td style="text-align:right">${cy} ${fmt(p.subtotal)}</td></tr><tr><td colspan="6" style="text-align:right;color:#4a5478">Tax (${esc(p.taxPct)}%)</td><td style="text-align:right">${cy} ${fmt(p.tax)}</td></tr><tr class="grand"><td colspan="6" style="text-align:right">Grand total (${cy})</td><td style="text-align:right">${cy} ${fmt(p.grand)}</td></tr></tfoot></table><div class="inv-footer">Thank you for choosing Perwaani General Trading &amp; Investment Co. Ltd.<br>This invoice is official proof of payment. Payment due within 30 days.</div></div>`;
}

function buildTicketHTML(t) {
  const cell = (label, val) => `<div><div class="tk-cell-label">${label}</div><div class="tk-cell-val">${esc(val||"—")}</div></div>`;
  const bal = calcBal(t.fees, t.amountPaid);
  return `<div class="ticket"><div class="tk-head"><div class="tk-brand"><img class="tk-logo" src="${printLogoUrl()}" alt="Perwaani"><div><div class="tk-company">PERWAANI</div><div class="tk-sub">General Trading &amp; Investment Co. Ltd</div></div></div><div class="tk-kind">Travel ticket<br><span class="tk-tag">#${esc(t.ticketNo)}</span></div></div><div class="tk-route"><div><div class="tk-stop-label">From</div><div class="tk-stop">${esc(t.from||"—")}</div></div><div class="tk-line">&#9992;</div><div style="text-align:right"><div class="tk-stop-label">To</div><div class="tk-stop">${esc(t.to||"—")}</div></div></div><div class="tk-grid">${cell("Passenger",t.passengerName)}${cell("Phone",t.phone)}${cell("Date",t.date)}${cell("Flight",t.flightNo)}${cell("Check-in",t.checkInTime)}${cell("Departure",t.departureTime)}${cell("Arrival",t.arrivalTime)}${cell("Baggage",t.weightKg?`${t.weightKg} kg`:"")}</div><div class="tk-total"><div><div class="tk-total-label">Service fee</div><div class="tk-total-val">$ ${fmt(t.fees)}</div></div><div class="tk-paid">Paid $ ${fmt(calcPaid(t.fees,t.amountPaid))}<br>${bal>OWED_EPS?`Balance due $ ${fmt(bal)}`:"Paid in full"}</div></div><div class="tk-foot">${COMPANY_ADDRESS} &nbsp; ${COMPANY_CONTACT}</div></div>`;
}

/* ══════════════════════════════════════════════
   ICONS  (decorative: hidden from screen readers)
══════════════════════════════════════════════ */
const Icon = ({ name, size=20 }) => {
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
    logout:<svg {...p}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>,
    users:<svg {...p}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>,
    transfer:<svg {...p}><path d="M17 3l4 4-4 4"/><path d="M3 7h18"/><path d="M7 21l-4-4 4-4"/><path d="M21 17H3"/></svg>,
    sun:<svg {...p}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>,
    moon:<svg {...p}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>,
  };
  return icons[name] || null;
};

/* ══════════════════════════════════════════════
   DIALOG BEHAVIOUR — Esc closes, focus moves in and is kept inside,
   page behind does not scroll, focus returns to the opener on close.
══════════════════════════════════════════════ */
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
function useDialog(onClose, initialSelector) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement;
    const node = ref.current;
    const first = (initialSelector && node?.querySelector(initialSelector)) || node?.querySelector(FOCUSABLE);
    first?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = e => {
      if (e.key === "Escape") { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== "Tab" || !node) return;
      const items = [...node.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const [a, z] = [items[0], items[items.length - 1]];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      if (opener && opener.focus && document.contains(opener)) opener.focus();
    };
  }, [initialSelector]);
  return ref;
}

function Drawer({ title, onClose, footer, children }) {
  const ref = useDialog(onClose, ".drawer-body input:not([readonly]), .drawer-body select");
  return (
    <div className="scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" ref={ref}>
        <div className="drawer-head">
          <h2 className="drawer-title" id="drawer-title">{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18}/></button>
        </div>
        <div className="drawer-body">{children}</div>
        <div className="drawer-foot">{footer}</div>
      </div>
    </div>
  );
}

function ConfirmModal({ title="Delete this record?", message, confirmLabel="Delete", onConfirm, onCancel }) {
  const ref = useDialog(onCancel, "[data-cancel]");
  return (
    <div className="dialog-scrim" onMouseDown={e => e.target === e.currentTarget && onCancel()}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-msg" ref={ref}>
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-msg">{message}</p>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel} data-cancel>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}><Icon name="trash" size={16}/>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════
   SMALL PIECES
══════════════════════════════════════════════ */
// Names shown in the error summary, so "Required" says which field it means.
const FIELD_NAMES = {
  receivingDate:"Date received", description:"Item", unitPrice:"Unit price", qty:"Quantity",
  senderName:"Sender name", senderContact:"Sender phone", receiverName:"Receiver name", receiverContact:"Receiver phone",
  amount:"Amount", amountPaid:"Amount paid", date:"Date", passengerName:"Passenger name", phone:"Phone",
  from:"From", to:"To", weightKg:"Baggage", fees:"Fee", departureTime:"Departure", arrivalTime:"Arrival",
  bookingDate:"Booking date", luggageKg:"Luggage", fare:"Fare", taxes:"Taxes", departureDate:"Departure date",
  full_name:"Full name", email:"Email address", password:"Password",
  senderPhone:"Sender phone", senderOffice:"Sending office", receiverPhone:"Receiver phone", receiverOffice:"Collects at",
  amountSent:"Amount sent", rate:"Rate", payoutAmount:"Receiver collects",
};
function ErrorSummary({ errors }) {
  const list = Object.entries(errors).filter(([, msg]) => msg);
  if (!list.length) return null;
  return (
    <div className="error-summary" role="alert">
      <strong>Fix {list.length === 1 ? "this" : `these ${list.length}`} before saving</strong>
      <ul>{list.map(([k, msg]) => <li key={k}>{FIELD_NAMES[k] || k}: {msg.charAt(0).toLowerCase() + msg.slice(1)}</li>)}</ul>
    </div>
  );
}

function Field({ id, label, required, error, hint, span, children }) {
  return (
    <div className={`field${span ? " span-2" : ""}`}>
      <label className="field-label" htmlFor={id}>{label}{required && <span className="req" aria-hidden="true">*</span>}</label>
      {children}
      {error ? <span className="field-error" id={`${id}-err`}>{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}
// shared props for an input or select inside <Field>
const ctl = (id, error, kind="input") => ({
  id, className: `${kind}${error ? " invalid" : ""}`,
  "aria-invalid": error ? true : undefined,
  "aria-describedby": error ? `${id}-err` : undefined,
});

const TagId = ({ children }) => <span className="tag-id">{children}</span>;
const Route = ({ from, to, icon="plane" }) => (
  <span className="route" aria-label={`${from || "unknown"} to ${to || "unknown"}`}>
    <span className="route-stop">{from || "—"}</span>
    <span className="route-line"><Icon name={icon} size={13}/></span>
    <span className="route-stop">{to || "—"}</span>
  </span>
);

const STATUS_TONE = { paid:"paid", confirmed:"paid", delivered:"paid", pending:"partial", partial:"partial", unpaid:"owed", cancelled:"owed", booked:"info" };
const StatusPill = ({ status }) => <span className={`pill ${STATUS_TONE[(status||"").toLowerCase()] || "neutral"}`}>{status || "—"}</span>;

const Toast = ({ msg, type, onClose }) => {
  useEffect(()=>{ const t=setTimeout(onClose, type==="error"?6000:3500); return ()=>clearTimeout(t); },[onClose,type]);
  const icon = type==="error" ? "alert" : type==="info" ? "info" : "check";
  return <div className={`toast ${type}`} role={type==="error"?"alert":"status"}><Icon name={icon} size={18}/><span>{msg}</span></div>;
};

function PageHead({ title, meta, children }) {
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

function RegisterTools({ search, setSearch, placeholder, owedOnly, setOwedOnly, onNew, newLabel, canCreate }) {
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
      <button type="button" className="btn btn-primary" onClick={onNew} disabled={!canCreate} title={canCreate?undefined:"Your role can't create records"}>
        <Icon name="plus" size={16}/>{newLabel}
      </button>
    </>
  );
}

function RegisterEmpty({ icon, filtered, title, body, action }) {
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

function RowActions({ label, onPrint, onEdit, onDelete, can }) {
  return (
    <div className="row-actions">
      {onPrint && <button type="button" className="icon-btn" onClick={onPrint} aria-label={`Print ${label}`} title="Print"><Icon name="print" size={16}/></button>}
      <button type="button" className="icon-btn" onClick={onEdit} disabled={!can("edit")} aria-label={`Edit ${label}`} title="Edit"><Icon name="edit" size={16}/></button>
      <button type="button" className="icon-btn danger" onClick={onDelete} disabled={!can("delete")} aria-label={`Delete ${label}`} title="Delete"><Icon name="trash" size={16}/></button>
    </div>
  );
}

function PaySummary({ cur, amount, amountPaid }) {
  if (amount === "" || amount == null || Number(amount) === 0) return <div className="pay-summary"/>;
  const bal = calcBal(amount, amountPaid);
  return (
    <div className="pay-summary" aria-live="polite">
      <span>Paid <b>{money(cur, calcPaid(amount, amountPaid))}</b></span>
      <span>Balance <b className={bal > OWED_EPS ? "owed" : ""}>{money(cur, bal)}</b></span>
      <StatusPill status={payStateOf(amount, amountPaid)}/>
    </div>
  );
}

function SaveButton({ saving, label, form }) {
  return (
    <button type="submit" form={form} className="btn btn-primary" disabled={saving}>
      {saving ? <span className="spinner" aria-hidden="true"/> : <Icon name="check" size={16}/>}
      {saving ? "Saving…" : label}
    </button>
  );
}

/* ══════════════════════════════════════════════
   LOGIN SCREEN
══════════════════════════════════════════════ */
function LoginScreen({ onLogin }) {
  const [email, setEmail]       = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState("");
  const [showPw, setShowPw]     = useState(false);
  const [theme, toggleTheme]    = useTheme();

  const submit = async (e) => {
    e && e.preventDefault();
    if (!email.trim()) { setError("Enter your email address."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError("That email address doesn't look right. Check it and try again."); return; }
    if (!password) { setError("Enter your password."); return; }
    setLoading(true); setError("");
    try {
      const session = await auth.signIn(email.trim(), password);
      let role = "viewer", fullName = session.user.email;
      try {
        const res = await fetch(
          `${SUPABASE_URL}/rest/v1/app_users?auth_id=eq.${session.user.id}&select=role,full_name`,
          { headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${session.access_token}` } }
        );
        const users = await res.json();
        if (Array.isArray(users) && users.length > 0) {
          role     = users[0].role     || "viewer";
          fullName = users[0].full_name || session.user.email;
        }
      } catch (_) { /* keep defaults */ }
      const expiresAt = Date.now() + ((session.expires_in || 3600) * 1000);
      const s = { token: session.access_token, refreshToken: session.refresh_token, userId: session.user.id, email: session.user.email, fullName, role, expiresAt };
      saveSession(s);
      onLogin(s);
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  };

  return (
    <main className="login">
      <section className="login-brand" aria-label="Perwaani">
        <div>
          <img className="login-logo" src={`${process.env.PUBLIC_URL}/logo.png`} alt="Perwaani GTI logo"/>
          <div className="login-company">PERWAANI</div>
          <div className="login-company-sub">General Trading &amp; Investment Co. Ltd</div>
        </div>
        <ul className="login-services">
          <li><Icon name="cargo" size={20}/><div><b>Cargo receiving</b><span>Consignments, senders, receivers and balances</span></div></li>
          <li><Icon name="ticket" size={20}/><div><b>Travel tickets</b><span>Issue and print passenger tickets</span></div></li>
          <li><Icon name="booking" size={20}/><div><b>Flight bookings</b><span>Fares, taxes and seat classes</span></div></li>
        </ul>
        <div className="login-address">{COMPANY_ADDRESS}</div>
      </section>

      <section className="login-form-wrap">
        <button type="button" className="theme-switch login-theme" onClick={toggleTheme} aria-label={theme==="dark"?"Switch to light mode":"Switch to dark mode"}>
          <Icon name={theme==="dark"?"sun":"moon"} size={16}/>
        </button>
        <form className="login-form" onSubmit={submit} noValidate>
          <h1>Sign in</h1>
          <p className="lead">Use the account your administrator set up for you.</p>
          {error && <div className="login-error" role="alert">{error}</div>}
          <Field id="login-email" label="Email address">
            <input {...ctl("login-email")} type="email" autoComplete="username" placeholder="you@example.com" value={email} autoFocus onChange={e=>setEmail(e.target.value)}/>
          </Field>
          <Field id="login-pw" label="Password">
            <div className="pw-wrap">
              <input {...ctl("login-pw")} type={showPw?"text":"password"} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/>
              <button type="button" className="pw-toggle" onClick={()=>setShowPw(p=>!p)} aria-pressed={showPw} aria-controls="login-pw">{showPw?"Hide":"Show"}</button>
            </div>
          </Field>
          <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
            {loading && <span className="spinner" aria-hidden="true"/>}
            {loading ? "Signing in…" : "Sign in"}
          </button>
          <p className="login-help">No account yet? Ask your administrator to add you.</p>
        </form>
      </section>
    </main>
  );
}

/* ══════════════════════════════════════════════
   USER MANAGEMENT  (Admin only)
══════════════════════════════════════════════ */
const ROLES = [
  { id:"admin",   label:"Admin",   desc:"Everything, including deleting records and managing users." },
  { id:"manager", label:"Manager", desc:"View, create and edit records. Can't delete or manage users." },
  { id:"staff",   label:"Staff",   desc:"View and create records. Can't edit or delete." },
  { id:"viewer",  label:"Viewer",  desc:"Read-only access to every page." },
];
const ROLE_TONE = { admin:"owed", manager:"info", staff:"paid", viewer:"neutral" };
const roleLabel = r => (ROLES.find(x => x.id === r) || ROLES[3]).label;

// Adding and removing users goes through the admin-users Edge Function
// (supabase/functions/admin-users), which checks the caller is an admin and
// uses the service-role key on the server.
const ADMIN_USERS_MISSING = "Adding and removing users needs the admin-users function. An administrator needs to deploy it: see supabase/functions/admin-users/README.md.";
async function callAdminUsers(token, body) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch { throw new Error("Couldn't reach Supabase. Check your connection and try again."); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 404 && !data.error) throw new Error(ADMIN_USERS_MISSING);
  if (!res.ok) throw new Error(data.error || data.message || data.msg || `The request failed (${res.status}).`);
  return data;
}

function UserManagement({ session, toast }) {
  const emptyUser = { email:"", full_name:"", password:"", role:"staff" };
  const [users, setUsers]       = useState([]);
  const [loading, setLoading]   = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving]     = useState(false);
  const [form, setForm]         = useState(emptyUser);
  const [errors, setErrors]     = useState({});
  const [confirmDelete, setConfirmDelete] = useState(null);
  const set = (k,v) => setForm(f=>({...f,[k]:v}));
  const authHeaders = { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${session.token}` };

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/app_users?select=*&order=created_at.desc`, {
        headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${session.token}` },
      });
      const data = await res.json();
      setUsers(Array.isArray(data) ? data : []);
    } catch(e) { toast("Couldn't load users. Check your connection and reload the page.","error"); }
    setLoading(false);
  }, [session.token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{ loadUsers(); },[loadUsers]);

  const closeForm = () => { setShowForm(false); setErrors({}); setForm(emptyUser); };

  const validate = () => {
    const e = V.run([
      ["full_name", () => V.required(form.full_name), () => V.minLen(form.full_name, 2)],
      ["email",     () => V.email(form.email)],
      ["password",  () => (!form.password || form.password.length < 6) ? "Use at least 6 characters" : null],
    ]);
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const createUser = async (ev) => {
    ev && ev.preventDefault();
    if (!validate()) return;
    setSaving(true);
    try {
      // The admin-users Edge Function creates the login and the profile on the
      // server, so public sign-up can stay switched off in Supabase.
      await callAdminUsers(session.token, { action: "create", email: form.email.trim(), full_name: form.full_name.trim(), password: form.password, role: form.role });
      toast(`${form.full_name.trim()} added. They can sign in now.`, "success");
      closeForm();
      loadUsers();
    } catch(e) {
      toast(e.message, "error");
    }
    setSaving(false);
  };

  const changeRole = async (userId, newRole) => {
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/app_users?id=eq.${userId}`, {
        method: "PATCH",
        headers: { "Content-Type":"application/json", ...authHeaders, "Prefer":"return=representation" },
        body: JSON.stringify({ role: newRole }),
      });
      await changedRows(res);
      setUsers(u => u.map(x => x.id===userId ? {...x, role:newRole} : x));
      toast(`Role changed to ${roleLabel(newRole)}`,"success");
    } catch(e) { toast("Couldn't change the role: "+e.message,"error"); }
  };

  const confirmDeleteUser = async () => {
    const u = confirmDelete;
    setConfirmDelete(null);
    try {
      // Removes the profile and the login itself, so they can't sign in at all
      const out = await callAdminUsers(session.token, { action: "delete", id: u.id });
      toast(out.warning || "User removed", out.warning ? "info" : "success");
      loadUsers();
    } catch(e) { toast("Couldn't remove the user: "+e.message,"error"); }
  };

  return (
    <div>
      {confirmDelete && (
        <ConfirmModal
          title="Remove this user?"
          message={`${confirmDelete.full_name || confirmDelete.email} will no longer be able to sign in to Perwaani. This can't be undone.`}
          confirmLabel="Remove user"
          onConfirm={confirmDeleteUser}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
      <PageHead title="Users" meta={<><strong>{users.length}</strong> {users.length===1?"person has":"people have"} access</>}>
        <button type="button" className="btn btn-primary" onClick={()=>setShowForm(true)}><Icon name="plus" size={16}/>Add user</button>
      </PageHead>
      <div className="panel">
        {loading ? <div className="loading"><span className="spinner"/></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {users.map(u=>{
                const self = u.auth_id===session.userId;
                return (
                  <tr key={u.id}>
                    <td className="who">{u.full_name||"—"}{self&&<span className="pill paid you">You</span>}</td>
                    <td className="muted">{u.email}</td>
                    <td>
                      {self ? <span className={`pill ${ROLE_TONE[u.role]||"neutral"}`}>{roleLabel(u.role)}</span> : (
                        <select className="select" style={{width:140,minHeight:34}} value={u.role} aria-label={`Role for ${u.full_name||u.email}`} onChange={e=>changeRole(u.id,e.target.value)}>
                          {ROLES.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
                        </select>
                      )}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="icon-btn danger" onClick={()=>setConfirmDelete(u)} disabled={self} aria-label={`Remove ${u.full_name||u.email}`} title={self?"You can't remove yourself":"Remove"}><Icon name="trash" size={16}/></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
        <ul className="role-list">
          {ROLES.map(r=><li key={r.id}><b>{r.label}</b>{r.desc}</li>)}
        </ul>
      </div>

      {showForm && (
        <Drawer title="Add a user" onClose={closeForm} footer={<><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={closeForm}>Cancel</button><SaveButton saving={saving} label="Add user" form="user-form"/></>}>
          <form id="user-form" onSubmit={createUser} noValidate>
            <div className="notice">
              <strong>Before you add someone:</strong> in Supabase, open Authentication, then Settings, and turn off &ldquo;Enable email confirmations&rdquo;. Otherwise the new account can&rsquo;t sign in.
            </div>
            <ErrorSummary errors={errors}/>
            <div className="fields">
              <Field id="u-name" label="Full name" required error={errors.full_name} span>
                <input {...ctl("u-name",errors.full_name)} value={form.full_name} onChange={e=>set("full_name",e.target.value)} autoComplete="off"/>
              </Field>
              <Field id="u-email" label="Email address" required error={errors.email} span>
                <input {...ctl("u-email",errors.email)} type="email" value={form.email} onChange={e=>set("email",e.target.value)} autoComplete="off"/>
              </Field>
              <Field id="u-pw" label="Temporary password" required error={errors.password} hint="At least 6 characters. Share it with them privately." span>
                <input {...ctl("u-pw",errors.password)} type="password" value={form.password} onChange={e=>set("password",e.target.value)} autoComplete="new-password"/>
              </Field>
              <Field id="u-role" label="Role" hint={ROLES.find(r=>r.id===form.role)?.desc} span>
                <select {...ctl("u-role",null,"select")} value={form.role} onChange={e=>set("role",e.target.value)}>
                  {ROLES.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </Field>
            </div>
          </form>
        </Drawer>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════
   GLOBAL SEARCH
══════════════════════════════════════════════ */
function GlobalSearch({ onNavigate }) {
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

/* ══════════════════════════════════════════════
   DASHBOARD
══════════════════════════════════════════════ */
function LedgerSide({ name, count, cur, billed, collected }) {
  const owed = Math.max(0, billed - collected);
  const pct = billed > 0 ? Math.min(100, (collected / billed) * 100) : 0;
  return (
    <div className="ledger-side">
      <div className="ledger-head"><h2 className="ledger-name">{name}</h2><span className="ledger-count">{count}</span></div>
      <div className="ledger-owed-label">Still owed</div>
      <div className={`ledger-owed ${owed > OWED_EPS ? "due" : "clear"}`}><span className="cur">{cur}</span>{fmt(owed)}</div>
      <div className="ledger-figs">
        <div><div className="ledger-fig-label">Billed</div><div className="ledger-fig">{money(cur, billed)}</div></div>
        <div><div className="ledger-fig-label">Collected</div><div className="ledger-fig">{money(cur, collected)}</div></div>
      </div>
      <div className="meter" role="img" aria-label={`${pct.toFixed(0)}% collected`}><span style={{width:`${pct}%`}}/></div>
      <div className="meter-note">{billed > 0 ? `${pct.toFixed(1)}% collected` : "Nothing billed yet"}</div>
    </div>
  );
}

// One line per currency, never added together
function CurrencyList({ entries, empty, render }) {
  const list = Object.entries(entries);
  if (!list.length) return <p className="muted">{empty}</p>;
  return <ul className="cur-list">{list.map(([c, v]) => <li key={c}>{render(c, v)}</li>)}</ul>;
}

function TransfersSummary({ transfers, missing, onNavigate }) {
  if (missing) return <p className="muted">Transfers aren't set up yet. See the Transfers page.</p>;
  const s = summarizeTransfers(transfers);
  return (
    <>
      <CurrencyList entries={s.waiting} empty="Nothing waiting for pickup."
        render={(c, w) => <><span className="cur-list-amt">{money(c, w.amount)}</span><span className="muted">{w.count} waiting for pickup</span></>}/>
      <CurrencyList entries={s.fees} empty="No fees earned yet."
        render={(c, v) => <><span className="cur-list-amt">{money(c, v)}</span><span className="muted">earned in fees</span></>}/>
      {Object.keys(s.owed).length > 0 && <CurrencyList entries={s.owed}
        render={(c, v) => <><span className="cur-list-amt owed">{money(c, v)}</span><span className="muted">senders still owe</span></>}/>}
      <button type="button" className="btn btn-secondary btn-sm" style={{marginTop:12}} onClick={()=>onNavigate("transfers")}>Open transfers</button>
    </>
  );
}

function Bars({ entries, format }) {
  const max = Math.max(1, ...entries.map(([,v]) => v));
  return (
    <div className="bars">
      {entries.map(([k,v]) => (
        <div className="bar-row" key={k}>
          <span>{k}</span><span className="bar-row-val">{format(v)}</span>
          <div className="meter neutral"><span style={{width:`${(v/max)*100}%`}}/></div>
        </div>
      ))}
    </div>
  );
}

function Dashboard({ cargo, tickets, bookings, transfers = [], transfersMissing, onNavigate }) {
  const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
  const cBilled = sum(cargo, r => Number(r.amount||0));
  const cPaid   = sum(cargo, r => calcPaid(r.amount, r.amountPaid));
  const tBilled = sum(tickets, r => Number(r.fees||0)) + sum(bookings, r => Number(r.total||0));
  const tPaid   = sum(tickets, r => calcPaid(r.fees, r.amountPaid)) + sum(bookings, r => calcPaid(r.total, r.amountPaid));

  const payBreak = {}, itemBreak = {};
  cargo.forEach(r => { const p = r.paymentMethod || "Other"; payBreak[p] = (payBreak[p]||0) + Number(r.amount||0); });
  cargo.forEach(r => { const d = r.description || "Other"; itemBreak[d] = (itemBreak[d]||0) + 1; });
  const byValue = o => Object.entries(o).sort((a,b) => b[1]-a[1]);

  const recent = [
    ...cargo.map(r => ({ kind:"Cargo", key:r.id, ref:<span className="item-chip">{r.description||"Cargo"}</span>, name:r.senderName||"—", sub:r.receiverName?`to ${r.receiverName}`:"", amount:money("SSP", r.amount), owed:calcBal(r.amount,r.amountPaid)>OWED_EPS, date:r.receivingDate })),
    ...tickets.map(r => ({ kind:"Ticket", key:r.id, ref:<TagId>#{r.ticketNo}</TagId>, name:r.passengerName||"—", sub:<Route from={r.from} to={r.to}/>, amount:money("$", r.fees), owed:calcBal(r.fees,r.amountPaid)>OWED_EPS, date:r.date })),
    ...bookings.map(r => ({ kind:"Booking", key:r.id, ref:<TagId>{r.bookingId||"—"}</TagId>, name:r.passengerName||"—", sub:<Route from={r.from} to={r.to}/>, amount:money("$", r.total), owed:calcBal(r.total,r.amountPaid)>OWED_EPS, date:r.bookingDate })),
    ...transfers.map(r => ({ kind:"Transfer", key:r.id, ref:<TagId>{r.ref}</TagId>, name:r.senderName||"—", sub:<Route from={r.senderOffice} to={r.receiverOffice} icon="transfer"/>, amount:money(r.payoutCurrency, r.payoutAmount), owed:owedOf(r)>OWED_EPS, date:r.date })),
  ].sort((a,b) => new Date(b.date||0) - new Date(a.date||0)).slice(0, 8);

  return (
    <div>
      <div className="panel ledger">
        <LedgerSide name="Cargo" cur="SSP" billed={cBilled} collected={cPaid} count={`${cargo.length} ${cargo.length===1?"shipment":"shipments"}`}/>
        <LedgerSide name="Travel" cur="$" billed={tBilled} collected={tPaid} count={`${tickets.length} tickets, ${bookings.length} bookings`}/>
      </div>

      <div className="dash-grid">
        <section className="panel">
          <div className="panel-head"><h2 className="panel-title">Latest activity</h2><span className="panel-note">Newest first</span></div>
          {recent.length === 0 ? (
            <div className="empty">
              <Icon name="cargo" size={44}/>
              <h3>Nothing recorded yet</h3>
              <p>Receive a shipment or issue a ticket and it will show up here.</p>
              <button type="button" className="btn btn-primary" onClick={()=>onNavigate("cargo")}><Icon name="plus" size={16}/>Receive cargo</button>
            </div>
          ) : (
            <div className="table-wrap" style={{marginTop:14}}><table>
              <thead><tr><th>Type</th><th>Reference</th><th>Customer</th><th>Date</th><th className="r">Amount</th></tr></thead>
              <tbody>{recent.map(r => (
                <tr key={`${r.kind}-${r.key}`}>
                  <td className="muted">{r.kind}</td>
                  <td>{r.ref}</td>
                  <td><div className="who">{r.name}</div><div className="who-sub">{r.sub}</div></td>
                  <td className="date">{r.date||"—"}</td>
                  <td className="r amt">{r.amount}{r.owed && <div><span className="pill owed" style={{marginTop:4}}>Owes</span></div>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>

        <aside className="panel panel-body">
          <div className="side-section">
            <h2 className="side-title">Money transfers</h2>
            <TransfersSummary transfers={transfers} missing={transfersMissing} onNavigate={onNavigate}/>
          </div>
          <div className="side-section">
            <h2 className="side-title">Cargo billed by payment method</h2>
            {byValue(payBreak).length ? <Bars entries={byValue(payBreak)} format={v=>money("SSP", v)}/> : <p className="muted">No cargo yet.</p>}
          </div>
          <div className="side-section">
            <h2 className="side-title">Most shipped items</h2>
            {byValue(itemBreak).length ? <Bars entries={byValue(itemBreak).slice(0,6)} format={v=>`${v} ${v===1?"shipment":"shipments"}`}/> : <p className="muted">No cargo yet.</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════
   CARGO REGISTER
══════════════════════════════════════════════ */
const CARGO_ITEMS = ["Clothes","M-items","Starlink","P-solar","S-battery","Cooking Oil","Dry Split Ginger","Ciggarettes","Onion","Garlic","Soda","G-Paste","Chairs","Electronics","Food Items","Documents","Other"];
const PAY_METHODS = ["Cash","Mobile Money","Bank Transfer","Credit","Ethiopia Birr"];

function CargoRegister({ data, setData, toast, can }) {
  const [showForm,setShowForm]=useState(false),[search,setSearch]=useState(""),[editing,setEditing]=useState(null),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const [owedOnly,setOwedOnly]=useState(false);
  const emptyForm={receivingDate:today(),description:"",unitKg:"",unitPrice:"",qty:"",senderName:"",senderLocation:"",senderContact:"",receiverName:"",receiverLocation:"",receiverContact:"",paymentMethod:"Cash",amount:"",amountPaid:""};
  const [form,setForm]=useState(emptyForm),[errors,setErrors]=useState({});
  // unit price × qty fills in the amount
  const set=(k,v)=>setForm(f=>{const nf={...f,[k]:v};if(k==="unitPrice"||k==="qty"){const p=parseFloat(k==="unitPrice"?v:nf.unitPrice)||0,q=parseFloat(k==="qty"?v:nf.qty)||0;nf.amount=p*q||"";}return nf;});
  const validate = () => {
    const e = V.run([
      ["receivingDate",  () => V.date(form.receivingDate)],
      ["description",    () => V.required(form.description)],
      ["unitPrice",      () => V.nonNegNum(form.unitPrice)],
      ["qty",            () => V.nonNegNum(form.qty)],
      ["senderName",     () => V.required(form.senderName), () => V.minLen(form.senderName, 2)],
      ["senderContact",  () => V.phone(form.senderContact)],
      ["receiverName",   () => V.required(form.receiverName), () => V.minLen(form.receiverName, 2)],
      ["receiverContact",() => V.phone(form.receiverContact)],
      ["amount",         () => V.positiveNum(form.amount)],
      ["amountPaid",     () => paidRule(form.amountPaid, form.amount)],
    ]);
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const close=()=>{setShowForm(false);setEditing(null);setErrors({});};
  const submit=async(ev)=>{
    ev && ev.preventDefault();
    if(!validate()) return;
    setSaving(true);
    try{
      if(editing){
        const row={...form,id:editing};
        await saveWithPaid("update","cargo",editing,toDB.cargo(row),toast);
        setData(d=>d.map(r=>r.id===editing?row:r));
        toast("Cargo entry updated","success");
      } else {
        const row={...form,id:uid("CRG")};
        await saveWithPaid("insert","cargo",null,toDB.cargo(row),toast);
        setData(d=>[row,...d]);
        toast("Cargo received","success");
      }
      close();setForm(emptyForm);
    }catch(e){toast("Couldn't save: "+e.message,"error");}
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("cargo",id);
      setData(d=>d.filter(r=>r.id!==id));
      toast("Cargo entry deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  const openNew=()=>{setForm(emptyForm);setEditing(null);setErrors({});setShowForm(true);};
  const openEdit=r=>{setForm(r);setEditing(r.id);setErrors({});setShowForm(true);};
  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.senderName,r.receiverName,r.senderContact,r.receiverContact,r.id,r.description].some(v=>String(v??"").toLowerCase().includes(q))&&(!owedOnly||calcBal(r.amount,r.amountPaid)>OWED_EPS));
  const total=filtered.reduce((s,r)=>s+Number(r.amount||0),0);
  const totalPaid=filtered.reduce((s,r)=>s+calcPaid(r.amount,r.amountPaid),0);
  const totalBal=filtered.reduce((s,r)=>s+calcBal(r.amount,r.amountPaid),0);
  const allOwed=data.reduce((s,r)=>s+calcBal(r.amount,r.amountPaid),0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal message="This cargo entry will be removed from the register. This can't be undone." onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      <PageHead title="Cargo register" meta={<><strong>{data.length}</strong> {data.length===1?"shipment":"shipments"}, <strong>{money("SSP",allOwed)}</strong> still owed</>}>
        <RegisterTools search={search} setSearch={setSearch} placeholder="Search sender, receiver, phone or item" owedOnly={owedOnly} setOwedOnly={setOwedOnly} onNew={openNew} newLabel="Receive cargo" canCreate={can("create")}/>
      </PageHead>

      {filtered.length===0 ? (
        <RegisterEmpty icon="cargo" filtered={data.length>0} title="No cargo received yet" body="Record each consignment as it arrives at the counter."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16}/>Receive cargo</button>}/>
      ) : (
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th>Sender</th><th>Receiver</th><th>Item</th><th>Date</th><th className="r">Qty</th><th className="r">Unit price</th><th>Method</th><th className="r">Amount (SSP)</th><th className="r">Paid</th><th className="r">Balance</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const bal=calcBal(r.amount,r.amountPaid);return(
            <tr key={r.id}>
              <td><div className="who">{r.senderName||"—"}</div><div className="who-sub">{r.senderLocation}</div></td>
              <td><div className="who">{r.receiverName||"—"}</div><div className="who-sub">{r.receiverLocation}</div></td>
              <td><span className="item-chip">{r.description||"—"}</span></td>
              <td className="date">{r.receivingDate||"—"}</td>
              <td className="r amt">{r.qty||"—"}</td>
              <td className="r amt">{fmt(r.unitPrice)}</td>
              <td><span className="method">{r.paymentMethod||"—"}</span></td>
              <td className="r amt" style={{fontWeight:600}}>{fmt(r.amount)}</td>
              <td className="r amt">{fmt(calcPaid(r.amount,r.amountPaid))}</td>
              <td className={`r amt ${bal>OWED_EPS?"owed":"settled"}`}>{bal>OWED_EPS?fmt(bal):"Paid"}</td>
              <td><RowActions label={`cargo from ${r.senderName}`} onEdit={()=>openEdit(r)} onDelete={()=>setConfirmDelete(r.id)} can={can}/></td>
            </tr>);})}</tbody>
          <tfoot><tr><td colSpan={7}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</td><td className="r">{fmt(total)}</td><td className="r">{fmt(totalPaid)}</td><td className={`r ${totalBal>OWED_EPS?"owed":""}`} style={totalBal>OWED_EPS?{color:"var(--owed)"}:undefined}>{fmt(totalBal)}</td><td/></tr></tfoot>
        </table></div></div>
      )}

      {showForm&&(
        <Drawer title={editing?"Edit cargo entry":"Receive cargo"} onClose={close}
          footer={<><PaySummary cur="SSP" amount={form.amount} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label={editing?"Save changes":"Save entry"} form="cargo-form"/></>}>
          <form id="cargo-form" onSubmit={submit} noValidate>
            <ErrorSummary errors={errors}/>
            <fieldset className="fieldset"><legend>Shipment</legend><div className="fields">
              <Field id="c-date" label="Date received" required error={errors.receivingDate}><input {...ctl("c-date",errors.receivingDate)} type="date" {...f("receivingDate")}/></Field>
              <Field id="c-item" label="Item" required error={errors.description}>
                <select {...ctl("c-item",errors.description,"select")} {...f("description")}><option value="">Choose an item</option>{CARGO_ITEMS.map(o=><option key={o}>{o}</option>)}</select>
              </Field>
              <Field id="c-unit" label="Unit or weight (kg)"><input {...ctl("c-unit")} {...f("unitKg")}/></Field>
              <Field id="c-qty" label="Quantity" error={errors.qty}><input {...ctl("c-qty",errors.qty)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("qty")}/></Field>
              <Field id="c-price" label="Unit price (SSP)" error={errors.unitPrice} hint="Price × quantity fills in the amount" span><input {...ctl("c-price",errors.unitPrice)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("unitPrice")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Sender</legend><div className="fields">
              <Field id="c-sname" label="Name" required error={errors.senderName} span><input {...ctl("c-sname",errors.senderName)} autoComplete="off" {...f("senderName")}/></Field>
              <Field id="c-sloc" label="Location"><input {...ctl("c-sloc")} {...f("senderLocation")}/></Field>
              <Field id="c-sphone" label="Phone" error={errors.senderContact}><input {...ctl("c-sphone",errors.senderContact)} type="tel" {...f("senderContact")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Receiver</legend><div className="fields">
              <Field id="c-rname" label="Name" required error={errors.receiverName} span><input {...ctl("c-rname",errors.receiverName)} autoComplete="off" {...f("receiverName")}/></Field>
              <Field id="c-rloc" label="Location"><input {...ctl("c-rloc")} {...f("receiverLocation")}/></Field>
              <Field id="c-rphone" label="Phone" error={errors.receiverContact}><input {...ctl("c-rphone",errors.receiverContact)} type="tel" {...f("receiverContact")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Payment</legend><div className="fields">
              <Field id="c-method" label="Method"><select {...ctl("c-method",null,"select")} {...f("paymentMethod")}>{PAY_METHODS.map(o=><option key={o}>{o}</option>)}</select></Field>
              <Field id="c-amount" label="Amount (SSP)" required error={errors.amount}><input {...ctl("c-amount",errors.amount)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amount")}/></Field>
              <Field id="c-paid" label="Amount paid (SSP)" error={errors.amountPaid} hint="Leave blank if paid in full" span><input {...ctl("c-paid",errors.amountPaid)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountPaid")}/></Field>
            </div></fieldset>
          </form>
        </Drawer>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════
   TICKETING
══════════════════════════════════════════════ */
function Ticketing({ data, setData, toast, can }) {
  const [showForm,setShowForm]=useState(false),[search,setSearch]=useState(""),[editing,setEditing]=useState(null),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const [owedOnly,setOwedOnly]=useState(false);

  // Next ticket number comes from the highest number in the data, never data.length,
  // so it stays right after deletions.
  const getNextTicket = () => data.length ? Math.max(...data.map(r => Number(r.ticketNo) || 0)) + 1 : 1001;

  const emptyForm={ticketNo:getNextTicket(),date:today(),passengerName:"",phone:"",fees:"",weightKg:"",checkInTime:"",departureTime:"",arrivalTime:"",from:"",to:"",flightNo:"",paymentStatus:"Paid",remarks:"",amountPaid:""};
  const [form,setForm]=useState(emptyForm),[errors,setErrors]=useState({});
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const validate = () => {
    const e = V.run([
      ["date",          () => V.date(form.date)],
      ["passengerName", () => V.required(form.passengerName), () => V.minLen(form.passengerName, 2)],
      ["phone",         () => V.phone(form.phone)],
      ["from",          () => V.required(form.from)],
      ["to",            () => V.required(form.to), () => V.notSameRoute(form.from, form.to)],
      ["weightKg",      () => V.nonNegNum(form.weightKg)],
      ["fees",          () => V.positiveNum(form.fees)],
      ["amountPaid",    () => paidRule(form.amountPaid, form.fees)],
    ]);
    if (form.checkInTime && form.departureTime && form.checkInTime >= form.departureTime)
      e.departureTime = "Departure must be after check-in";
    if (form.departureTime && form.arrivalTime && form.arrivalTime <= form.departureTime)
      e.arrivalTime = "Arrival must be after departure";
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const close=()=>{setShowForm(false);setEditing(null);setErrors({});};
  const submit=async(ev)=>{
    ev && ev.preventDefault();
    if(!validate()) return;
    setSaving(true);
    try{
      const id=editing||uid("TKT"),row={...form,id};
      if(editing){
        await saveWithPaid("update","tickets",editing,toDB.tickets(row),toast);
        setData(d=>d.map(r=>r.id===editing?row:r));
        toast(`Ticket #${row.ticketNo} updated`,"success");
      } else {
        // The database assigns the ticket number (supabase/ticket-booking-numbers.sql);
        // show the one it saved, which may differ from the number guessed here.
        const saved=await saveWithPaid("insert","tickets",null,toDB.tickets(row),toast);
        const ticketNo=savedField(saved,"ticket_no")??row.ticketNo;
        setData(d=>[{...row,ticketNo},...d]);
        toast(`Ticket #${ticketNo} issued`,"success");
      }
      close();
    }catch(e){toast("Couldn't save: "+e.message,"error");}
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("tickets",id);
      setData(d=>d.filter(r=>r.id!==id));
      toast("Ticket deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  const openNew=()=>{setForm({...emptyForm,ticketNo:getNextTicket()});setEditing(null);setErrors({});setShowForm(true);};
  const openEdit=r=>{setForm(r);setEditing(r.id);setErrors({});setShowForm(true);};
  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.passengerName,r.ticketNo,r.phone,r.from,r.to,r.flightNo].some(v=>String(v??"").toLowerCase().includes(q))&&(!owedOnly||calcBal(r.fees,r.amountPaid)>OWED_EPS));
  const totalFees=filtered.reduce((s,r)=>s+Number(r.fees||0),0);
  const totalPaid=filtered.reduce((s,r)=>s+calcPaid(r.fees,r.amountPaid),0),totalBal=filtered.reduce((s,r)=>s+calcBal(r.fees,r.amountPaid),0);
  const allOwed=data.reduce((s,r)=>s+calcBal(r.fees,r.amountPaid),0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal title="Delete this ticket?" message="The ticket will be removed from the register. This can't be undone." onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      <PageHead title="Tickets" meta={<><strong>{data.length}</strong> {data.length===1?"ticket":"tickets"} issued, <strong>{money("$",allOwed)}</strong> still owed</>}>
        <RegisterTools search={search} setSearch={setSearch} placeholder="Search passenger, ticket, phone or city" owedOnly={owedOnly} setOwedOnly={setOwedOnly} onNew={openNew} newLabel="Issue ticket" canCreate={can("create")}/>
      </PageHead>

      {filtered.length===0 ? (
        <RegisterEmpty icon="ticket" filtered={data.length>0} title="No tickets issued yet" body="Issued tickets appear here and can be printed for the passenger."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16}/>Issue ticket</button>}/>
      ) : (
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th>Ticket</th><th>Passenger</th><th>Route</th><th>Flight</th><th>Date</th><th>Departs</th><th className="r">Fee (USD)</th><th className="r">Paid</th><th className="r">Balance</th><th>Status</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const bal=calcBal(r.fees,r.amountPaid);return(
            <tr key={r.id}>
              <td><TagId>#{r.ticketNo}</TagId></td>
              <td><div className="who">{r.passengerName||"—"}</div><div className="who-sub">{r.phone}</div></td>
              <td><Route from={r.from} to={r.to}/></td>
              <td className="amt">{r.flightNo||"—"}</td>
              <td className="date">{r.date||"—"}</td>
              <td className="date">{r.departureTime||"—"}</td>
              <td className="r amt" style={{fontWeight:600}}>{fmt(r.fees)}</td>
              <td className="r amt">{fmt(calcPaid(r.fees,r.amountPaid))}</td>
              <td className={`r amt ${bal>OWED_EPS?"owed":"settled"}`}>{bal>OWED_EPS?fmt(bal):"Paid"}</td>
              <td><StatusPill status={r.paymentStatus}/></td>
              <td><RowActions label={`ticket ${r.ticketNo}`} onPrint={()=>printInNewWindow(buildTicketHTML(r))} onEdit={()=>openEdit(r)} onDelete={()=>setConfirmDelete(r.id)} can={can}/></td>
            </tr>);})}</tbody>
          <tfoot><tr><td colSpan={6}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</td><td className="r">{fmt(totalFees)}</td><td className="r">{fmt(totalPaid)}</td><td className="r" style={totalBal>OWED_EPS?{color:"var(--owed)"}:undefined}>{fmt(totalBal)}</td><td colSpan={2}/></tr></tfoot>
        </table></div></div>
      )}

      {showForm&&(
        <Drawer title={editing?`Edit ticket #${form.ticketNo}`:"Issue ticket"} onClose={close}
          footer={<><PaySummary cur="$" amount={form.fees} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label={editing?"Save changes":"Issue ticket"} form="ticket-form"/></>}>
          <form id="ticket-form" onSubmit={submit} noValidate>
            <ErrorSummary errors={errors}/>
            <fieldset className="fieldset"><legend>Passenger</legend><div className="fields">
              <Field id="t-no" label="Ticket number" hint={editing?undefined:"Confirmed when saved; it can change if someone else saves first"}><input {...ctl("t-no")} value={form.ticketNo||""} readOnly/></Field>
              <Field id="t-date" label="Date" required error={errors.date}><input {...ctl("t-date",errors.date)} type="date" {...f("date")}/></Field>
              <Field id="t-name" label="Passenger name" required error={errors.passengerName}><input {...ctl("t-name",errors.passengerName)} autoComplete="off" {...f("passengerName")}/></Field>
              <Field id="t-phone" label="Phone" error={errors.phone}><input {...ctl("t-phone",errors.phone)} type="tel" {...f("phone")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Flight</legend><div className="fields">
              <Field id="t-from" label="From" required error={errors.from}><input {...ctl("t-from",errors.from)} placeholder="Juba" {...f("from")}/></Field>
              <Field id="t-to" label="To" required error={errors.to}><input {...ctl("t-to",errors.to)} {...f("to")}/></Field>
              <Field id="t-flight" label="Flight number"><input {...ctl("t-flight")} {...f("flightNo")}/></Field>
              <Field id="t-kg" label="Baggage (kg)" error={errors.weightKg}><input {...ctl("t-kg",errors.weightKg)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("weightKg")}/></Field>
              <Field id="t-checkin" label="Check-in"><input {...ctl("t-checkin")} type="time" {...f("checkInTime")}/></Field>
              <Field id="t-dep" label="Departure" error={errors.departureTime}><input {...ctl("t-dep",errors.departureTime)} type="time" {...f("departureTime")}/></Field>
              <Field id="t-arr" label="Arrival" error={errors.arrivalTime}><input {...ctl("t-arr",errors.arrivalTime)} type="time" {...f("arrivalTime")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Payment</legend><div className="fields">
              <Field id="t-fee" label="Fee (USD)" required error={errors.fees}><input {...ctl("t-fee",errors.fees)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("fees")}/></Field>
              <Field id="t-paid" label="Amount paid (USD)" error={errors.amountPaid} hint="Leave blank if paid in full"><input {...ctl("t-paid",errors.amountPaid)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountPaid")}/></Field>
              <Field id="t-status" label="Status"><select {...ctl("t-status",null,"select")} {...f("paymentStatus")}>{["Paid","Pending","Partial","Cancelled"].map(o=><option key={o}>{o}</option>)}</select></Field>
              <Field id="t-remarks" label="Remarks"><input {...ctl("t-remarks")} {...f("remarks")}/></Field>
            </div></fieldset>
          </form>
        </Drawer>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════
   BOOKINGS
══════════════════════════════════════════════ */
function Bookings({ data, setData, toast, can }) {
  const [showForm,setShowForm]=useState(false),[search,setSearch]=useState(""),[editing,setEditing]=useState(null),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const [owedOnly,setOwedOnly]=useState(false);
  const emptyForm={bookingDate:today(),passengerName:"",phone:"",idPassport:"",from:"",to:"",flightNo:"",departureDate:"",departureTime:"",seatClass:"Economy",luggageKg:"",fare:"",taxes:"",total:0,status:"Booked",amountPaid:""};
  const [form,setForm]=useState(emptyForm),[errors,setErrors]=useState({});
  const set=(k,v)=>setForm(f=>{const nf={...f,[k]:v};if(k==="fare"||k==="taxes")nf.total=(parseFloat(k==="fare"?v:nf.fare)||0)+(parseFloat(k==="taxes"?v:nf.taxes)||0);return nf;});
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
    setErrors(e);
    return Object.keys(e).length === 0;
  };
  const getNextBookingId = () => {
    if (!data.length) return "BKG-0001";
    const maxSeq = Math.max(...data.map(r => { const m = (r.bookingId || "").match(/BKG-(\d+)/); return m ? parseInt(m[1], 10) : 0; }));
    return `BKG-${String(maxSeq + 1).padStart(4, "0")}`;
  };
  const close=()=>{setShowForm(false);setEditing(null);setErrors({});};
  const submit=async(ev)=>{
    ev && ev.preventDefault();
    if(!validate()) return;
    setSaving(true);
    try{
      const id=editing||uid("B"),bkgId=editing?form.bookingId:getNextBookingId(),total=(parseFloat(form.fare)||0)+(parseFloat(form.taxes)||0),row={...form,id,bookingId:bkgId,total};
      if(editing){
        await saveWithPaid("update","bookings",editing,toDB.bookings(row),toast);
        setData(d=>d.map(r=>r.id===editing?row:r));
        toast(`Booking ${bkgId} updated`,"success");
      } else {
        // The database assigns the booking ID (supabase/ticket-booking-numbers.sql)
        const saved=await saveWithPaid("insert","bookings",null,toDB.bookings(row),toast);
        const bookingId=savedField(saved,"booking_id")??bkgId;
        setData(d=>[{...row,bookingId},...d]);
        toast(`Booking ${bookingId} created`,"success");
      }
      close();setForm(emptyForm);
    }catch(e){toast("Couldn't save: "+e.message,"error");}
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("bookings",id);
      setData(d=>d.filter(r=>r.id!==id));
      toast("Booking deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  const openNew=()=>{setForm(emptyForm);setEditing(null);setErrors({});setShowForm(true);};
  const openEdit=r=>{setForm(r);setEditing(r.id);setErrors({});setShowForm(true);};
  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.passengerName,r.bookingId,r.phone,r.from,r.to,r.flightNo].some(v=>String(v??"").toLowerCase().includes(q))&&(!owedOnly||calcBal(r.total,r.amountPaid)>OWED_EPS));
  const totalRev=filtered.reduce((s,r)=>s+Number(r.total||0),0);
  const totalPaid=filtered.reduce((s,r)=>s+calcPaid(r.total,r.amountPaid),0),totalBal=filtered.reduce((s,r)=>s+calcBal(r.total,r.amountPaid),0);
  const allOwed=data.reduce((s,r)=>s+calcBal(r.total,r.amountPaid),0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal title="Delete this booking?" message="The booking will be removed from the register. This can't be undone." onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      <PageHead title="Bookings" meta={<><strong>{data.length}</strong> {data.length===1?"booking":"bookings"}, <strong>{money("$",allOwed)}</strong> still owed</>}>
        <RegisterTools search={search} setSearch={setSearch} placeholder="Search passenger, booking, phone or city" owedOnly={owedOnly} setOwedOnly={setOwedOnly} onNew={openNew} newLabel="New booking" canCreate={can("create")}/>
      </PageHead>

      {filtered.length===0 ? (
        <RegisterEmpty icon="booking" filtered={data.length>0} title="No bookings yet" body="Book a flight for a passenger and track the fare and payment here."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16}/>New booking</button>}/>
      ) : (
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th>Booking</th><th>Passenger</th><th>Route</th><th>Class</th><th>Departs</th><th className="r">Fare</th><th className="r">Taxes</th><th className="r">Total (USD)</th><th className="r">Paid</th><th className="r">Balance</th><th>Status</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const bal=calcBal(r.total,r.amountPaid);return(
            <tr key={r.id}>
              <td><TagId>{r.bookingId||"—"}</TagId></td>
              <td><div className="who">{r.passengerName||"—"}</div><div className="who-sub">{r.phone}</div></td>
              <td><Route from={r.from} to={r.to}/></td>
              <td>{r.seatClass||"—"}</td>
              <td className="date">{r.departureDate||"—"}{r.departureTime?` ${r.departureTime}`:""}</td>
              <td className="r amt">{fmt(r.fare)}</td>
              <td className="r amt">{fmt(r.taxes)}</td>
              <td className="r amt" style={{fontWeight:600}}>{fmt(r.total)}</td>
              <td className="r amt">{fmt(calcPaid(r.total,r.amountPaid))}</td>
              <td className={`r amt ${bal>OWED_EPS?"owed":"settled"}`}>{bal>OWED_EPS?fmt(bal):"Paid"}</td>
              <td><StatusPill status={r.status}/></td>
              <td><RowActions label={`booking ${r.bookingId}`} onEdit={()=>openEdit(r)} onDelete={()=>setConfirmDelete(r.id)} can={can}/></td>
            </tr>);})}</tbody>
          <tfoot><tr><td colSpan={7}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</td><td className="r">{fmt(totalRev)}</td><td className="r">{fmt(totalPaid)}</td><td className="r" style={totalBal>OWED_EPS?{color:"var(--owed)"}:undefined}>{fmt(totalBal)}</td><td colSpan={2}/></tr></tfoot>
        </table></div></div>
      )}

      {showForm&&(
        <Drawer title={editing?`Edit booking ${form.bookingId||""}`:"New booking"} onClose={close}
          footer={<><PaySummary cur="$" amount={form.total} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label={editing?"Save changes":"Create booking"} form="booking-form"/></>}>
          <form id="booking-form" onSubmit={submit} noValidate>
            <ErrorSummary errors={errors}/>
            <fieldset className="fieldset"><legend>Passenger</legend><div className="fields">
              <Field id="b-id" label="Booking ID" hint={editing?undefined:"Confirmed when saved; it can change if someone else saves first"}><input {...ctl("b-id")} value={editing?form.bookingId||"":getNextBookingId()} readOnly/></Field>
              <Field id="b-date" label="Booking date" required error={errors.bookingDate}><input {...ctl("b-date",errors.bookingDate)} type="date" {...f("bookingDate")}/></Field>
              <Field id="b-name" label="Passenger name" required error={errors.passengerName}><input {...ctl("b-name",errors.passengerName)} autoComplete="off" {...f("passengerName")}/></Field>
              <Field id="b-phone" label="Phone" error={errors.phone}><input {...ctl("b-phone",errors.phone)} type="tel" {...f("phone")}/></Field>
              <Field id="b-passport" label="ID or passport number" span><input {...ctl("b-passport")} {...f("idPassport")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Flight</legend><div className="fields">
              <Field id="b-from" label="From" required error={errors.from}><input {...ctl("b-from",errors.from)} placeholder="Juba" {...f("from")}/></Field>
              <Field id="b-to" label="To" required error={errors.to}><input {...ctl("b-to",errors.to)} {...f("to")}/></Field>
              <Field id="b-flight" label="Flight number"><input {...ctl("b-flight")} {...f("flightNo")}/></Field>
              <Field id="b-class" label="Seat class"><select {...ctl("b-class",null,"select")} {...f("seatClass")}>{["Economy","Business","First Class"].map(o=><option key={o}>{o}</option>)}</select></Field>
              <Field id="b-depdate" label="Departure date" error={errors.departureDate}><input {...ctl("b-depdate",errors.departureDate)} type="date" {...f("departureDate")}/></Field>
              <Field id="b-deptime" label="Departure time"><input {...ctl("b-deptime")} type="time" {...f("departureTime")}/></Field>
              <Field id="b-kg" label="Luggage (kg)" error={errors.luggageKg}><input {...ctl("b-kg",errors.luggageKg)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("luggageKg")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Fare and payment</legend><div className="fields">
              <Field id="b-fare" label="Fare (USD)" required error={errors.fare}><input {...ctl("b-fare",errors.fare)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("fare")}/></Field>
              <Field id="b-tax" label="Taxes (USD)" error={errors.taxes}><input {...ctl("b-tax",errors.taxes)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("taxes")}/></Field>
              <Field id="b-total" label="Total (USD)" hint="Fare plus taxes"><input {...ctl("b-total")} value={fmt(form.total)} readOnly/></Field>
              <Field id="b-paid" label="Amount paid (USD)" error={errors.amountPaid} hint="Leave blank if paid in full"><input {...ctl("b-paid",errors.amountPaid)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountPaid")}/></Field>
              <Field id="b-status" label="Status" span><select {...ctl("b-status",null,"select")} {...f("status")}>{["Booked","Confirmed","Cancelled","Pending"].map(o=><option key={o}>{o}</option>)}</select></Field>
            </div></fieldset>
          </form>
        </Drawer>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════
   MONEY TRANSFERS
   Senders usually pay SSP at one office; receivers collect Birr at another.
   Paying out goes through the database (pay_out_transfer), which checks the
   pickup code, so it can't be done by editing the record.
══════════════════════════════════════════════ */
const curName = c => CURRENCY_NAMES[c] || c;
const TRANSFER_TONE = { "Waiting":"partial", "Paid out":"paid", "Cancelled":"neutral", "Refunded":"neutral" };
const TransferStatus = ({ status }) => <span className={`pill ${TRANSFER_TONE[status] || "neutral"}`}>{statusLabel(status)}</span>;

// "SSP 1,200,000 and USD 300" — totals stay per currency
const perCurrency = (rows, curOf, amtOf) => {
  const sums = {};
  rows.forEach(r => { const c = curOf(r); sums[c] = (sums[c] || 0) + (Number(amtOf(r)) || 0); });
  const parts = Object.entries(sums).filter(([, v]) => v).map(([c, v]) => money(c, v));
  return parts.length ? parts.join(" and ") : "0";
};

const PAYOUT_ERRORS = [
  [/wrong code/, "That pickup code doesn't match. Ask the receiver to check their receipt."],
  [/already closed/, "This transfer is no longer waiting for pickup. Reload the page to see its status."],
  [/not found/, "This transfer no longer exists. Reload the page."],
];
const payoutError = msg => (PAYOUT_ERRORS.find(([re]) => re.test(msg)) || [null, msg])[1];

// Printed transfer receipt: follows Perwaani's paper "Sending Form"
// (docs/reference/sending-form-template.jpg), with English labels on the left
// and the form's Arabic labels on the right.
const SENDING_FORM_PHONES = ["+211 (0) 920 000 149", "+211 (0) 910 131 930", "+211 (0) 985 719 999"];
const OFFICE_COUNTRY = { Juba:"South Sudan", Pochalla:"South Sudan", Gambella:"Ethiopia", Pinyudo:"Ethiopia", Abobo:"Ethiopia", Dimma:"Ethiopia" };

function buildTransferReceiptHTML(t) {
  const row = (en, ar, val, extra = "") => `<div class="sf-row"><span class="sf-en">${en}:</span><span class="sf-val">${val}</span>${extra}<span class="sf-ar" dir="rtl" lang="ar">${ar}:</span></div>`;
  const amt = (cur, n) => `${esc(cur)} ${fmt(n)}`;
  const owed = owedOf(t);
  const serial = (String(t.ref || "").match(/(\d+)$/)?.[1] || "").padStart(4, "0");
  const office = t.senderOffice || "";
  const place = office ? `${office}${OFFICE_COUNTRY[office] ? ` - ${OFFICE_COUNTRY[office]}` : ""}` : "South Sudan";
  const rate = t.sentCurrency === t.payoutCurrency ? "" : ` <span class="sf-small">(rate ${fmt(t.rate)} ${esc(curName(t.sentCurrency))} = 1 ${esc(curName(t.payoutCurrency))})</span>`;
  const amountVal = amt(t.sentCurrency, t.amountSent) + rate
    + (owed > OWED_EPS ? ` <span class="sf-small sf-owed">paid ${amt(t.sentCurrency, paidByCustomer(t))}, balance due ${amt(t.sentCurrency, owed)}</span>` : "");
  const stamp = t.status === "Cancelled" || t.status === "Refunded"
    ? `<div class="sf-stamp void">${esc(t.status.toUpperCase())}</div>`
    : owed <= OWED_EPS ? `<div class="sf-stamp"><span>PAID</span><small>${esc(t.date || "")}</small></div>` : "";
  const paidOut = t.status === "Paid out"
    ? `<div class="sf-paidout">Paid out ${esc(String(t.paidOutAt || "").slice(0, 10))} to ${esc(t.collectorName || t.receiverName)}${t.collectorId ? ` (ID ${esc(t.collectorId)})` : ""}${t.paidOutBy ? ` by ${esc(t.paidOutBy)}` : ""}.</div>` : "";
  return `<div class="sf">`
    + `<div class="sf-head">`
    +   `<div class="sf-brand"><img class="sf-logo" src="${printLogoUrl()}" alt="Perwaani"><div class="sf-no">No. <span>${esc(serial)}</span></div></div>`
    +   `<div class="sf-title"><div class="sf-company">PER WAANI GENERAL TRADING<br>&amp; INVESTMENT CO. LTD</div>`
    +     `<div class="sf-kind-row"><div class="sf-kind"><span>SENDING FORM</span><span dir="rtl" lang="ar" class="sf-kind-ar">ايصال الارسال</span></div>`
    +     `<div class="sf-date"><span class="sf-en">Date:</span><span class="sf-val">${esc(t.date || "")}</span><span class="sf-ar" dir="rtl" lang="ar">التاريخ:</span></div></div></div>`
    + `</div>`
    + `<div class="sf-body">${stamp}`
    +   row("Sender", "الراسل", esc(t.senderName || ""))
    +   row("Contact", "تلفون المرسل", esc(t.senderPhone || ""))
    +   row("Receiver", "المستلم", esc(t.receiverName || ""))
    +   row("Contact", "تلفون المستلم", esc(t.receiverPhone || ""))
    +   row("Amount", "المبلغ", amountVal)
    +   row("Commission", "العمولة", amt(t.sentCurrency, t.fee))
    +   row("Receiver collects", "المبلغ المستلم", `${amt(t.payoutCurrency, t.payoutAmount)} at ${esc(t.receiverOffice || "")}`,
          `<span class="sf-code-wrap">Pickup code <b class="sf-code">${esc(t.pickupCode)}</b></span>`)
    +   `<div class="sf-row sf-last"><span class="sf-en">Cashier Sign:</span><span class="sf-val"></span><span class="sf-ar" dir="rtl" lang="ar">توقيع الصراف:</span>`
    +     `<span class="sf-en sf-gap">Branch:</span><span class="sf-val">${esc(office)}</span><span class="sf-ar" dir="rtl" lang="ar">الفرع:</span></div>`
    +   paidOut
    + `</div>`
    + `<div class="sf-foot"><div class="sf-phones">${SENDING_FORM_PHONES.map(n => `<div>${n}</div>`).join("")}</div><div>perwaani2023@gmail.com</div><div>${esc(place)}</div></div>`
    + `<div class="sf-note">Give the pickup code only to the receiver. Perwaani asks for the code and an ID before paying out.</div>`
    + `</div>`;
}

function PayOutDialog({ transfer: t, onClose, onPaid }) {
  const [code, setCode] = useState("");
  const [collector, setCollector] = useState(t.receiverName || "");
  const [collectorId, setCollectorId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useDialog(onClose, "#po-code");
  const submit = async e => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) { setError("Enter the 6-digit pickup code from the receiver."); return; }
    if (!collector.trim()) { setError("Enter the name of the person collecting."); return; }
    if (!collectorId.trim()) { setError("Enter the number on their ID or passport."); return; }
    setBusy(true); setError("");
    try {
      const row = await sb.rpc("pay_out_transfer", { p_id: t.id, p_code: code.trim(), p_collector: collector.trim(), p_collector_id: collectorId.trim() });
      onPaid(transferFromDB(Array.isArray(row) ? row[0] : row));
    } catch (err) { setError(payoutError(err.message)); setBusy(false); }
  };
  return (
    <div className="dialog-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="po-title" ref={ref} onSubmit={submit} noValidate>
        <h2 id="po-title">Pay out {t.ref}</h2>
        <p>Hand over <b className="num">{money(t.payoutCurrency, t.payoutAmount)}</b> to {t.receiverName || "the receiver"} at {t.receiverOffice || "this office"} only after the code matches and you've checked their ID.</p>
        {error && <div className="login-error" role="alert" style={{marginTop:14}}>{error}</div>}
        <div className="fields" style={{marginTop:16}}>
          <Field id="po-code" label="Pickup code" span><input {...ctl("po-code")} inputMode="numeric" autoComplete="off" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g, ""))}/></Field>
          <Field id="po-who" label="Collected by"><input {...ctl("po-who")} value={collector} onChange={e=>setCollector(e.target.value)}/></Field>
          <Field id="po-id" label="ID or passport number"><input {...ctl("po-id")} value={collectorId} onChange={e=>setCollectorId(e.target.value)}/></Field>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-hidden="true"/> : <Icon name="check" size={16}/>}{busy ? "Checking…" : "Pay out"}</button>
        </div>
      </form>
    </div>
  );
}

function SavedTransferDialog({ transfer: t, onClose }) {
  const ref = useDialog(onClose, "[data-print]");
  return (
    <div className="dialog-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="st-title" ref={ref}>
        <h2 id="st-title">Transfer {t.ref} saved</h2>
        <p>Give the sender their receipt. The receiver needs this code to collect <b className="num">{money(t.payoutCurrency, t.payoutAmount)}</b> at {t.receiverOffice}.</p>
        <div className="code-display" aria-label={`Pickup code ${t.pickupCode.split("").join(" ")}`}>{t.pickupCode}</div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Done</button>
          <button type="button" className="btn btn-primary" data-print onClick={()=>printInNewWindow(buildTransferReceiptHTML(t))}><Icon name="print" size={16}/>Print receipt</button>
        </div>
      </div>
    </div>
  );
}

function Transfers({ data, setData, toast, can, missing }) {
  const [showForm,setShowForm]=useState(false),[search,setSearch]=useState(""),[editing,setEditing]=useState(null),[saving,setSaving]=useState(false);
  const [confirmDelete,setConfirmDelete]=useState(null);
  const [waitingOnly,setWaitingOnly]=useState(false);
  const [payingOut,setPayingOut]=useState(null);
  const [justSaved,setJustSaved]=useState(null);
  const emptyForm={date:today(),senderName:"",senderPhone:"",senderOffice:"Juba",receiverName:"",receiverPhone:"",receiverOffice:"",amountSent:"",sentCurrency:"SSP",fee:"",rate:"",payoutAmount:"",payoutCurrency:"ETB",amountPaid:"",status:"Waiting",remarks:""};
  const [form,setForm]=useState(emptyForm),[errors,setErrors]=useState({});
  // amount, rate or currency changes work out the payout again; staff can still round it by hand
  const set=(k,v)=>{
    setForm(f=>{const nf={...f,[k]:v};if(["amountSent","rate","sentCurrency","payoutCurrency"].includes(k))nf.payoutAmount=calcPayout(nf.amountSent,nf.rate,nf.sentCurrency,nf.payoutCurrency);return nf;});
    // a field's error goes away as soon as it's changed; the payout follows the rate
    setErrors(e=>{if(!e[k]&&!(k==="rate"&&e.payoutAmount))return e;const n={...e};delete n[k];if(k==="rate"||k==="amountSent")delete n.payoutAmount;return n;});
  };
  const sameCur=form.sentCurrency===form.payoutCurrency;

  const validate=()=>{
    const e=V.run([
      ["date",          ()=>V.date(form.date)],
      ["senderName",    ()=>V.required(form.senderName),()=>V.minLen(form.senderName,2)],
      ["senderPhone",   ()=>V.phone(form.senderPhone)],
      ["senderOffice",  ()=>V.required(form.senderOffice)],
      ["receiverName",  ()=>V.required(form.receiverName),()=>V.minLen(form.receiverName,2)],
      ["receiverPhone", ()=>V.phone(form.receiverPhone)],
      ["receiverOffice",()=>V.required(form.receiverOffice)],
      ["amountSent",    ()=>V.positiveNum(form.amountSent)],
      ["fee",           ()=>V.nonNegNum(form.fee)],
      ["rate",          ()=>sameCur?null:(form.rate===""||form.rate==null?"Enter the rate":V.positiveNum(form.rate))],
      ["payoutAmount",  ()=>V.positiveNum(form.payoutAmount)],
      ["amountPaid",    ()=>paidRule(form.amountPaid,totalDue(form))],
    ]);
    if(e.rate||e.amountSent)delete e.payoutAmount; // one problem, one message
    setErrors(e);
    return Object.keys(e).length===0;
  };
  const close=()=>{setShowForm(false);setEditing(null);setErrors({});};
  const submit=async(ev)=>{
    ev&&ev.preventDefault();
    if(!validate())return;
    setSaving(true);
    try{
      if(editing){
        const row={...form,id:editing};
        await sb.update("transfers",editing,transferToDB(row),TRANSFER_COLUMNS);
        setData(d=>d.map(r=>r.id===editing?row:r));
        toast(`Transfer ${row.ref} updated`,"success");
        close();
      }else{
        const draft={...form,id:uid("TRF"),ref:nextTransferRef(data),pickupCode:makePickupCode(),status:"Waiting"};
        // The database replaces the reference with the next one from its own
        // counter (supabase/transfers.sql); use the transfer exactly as saved.
        const saved=await sb.insert("transfers",transferToDB(draft),TRANSFER_COLUMNS);
        const savedRow=Array.isArray(saved)?saved[0]:saved;
        // the code isn't read back (it's hidden), so keep the one just saved
        const row=savedRow?{...transferFromDB(savedRow),pickupCode:draft.pickupCode}:draft;
        setData(d=>[row,...d]);
        close();setForm(emptyForm);
        setJustSaved(row);
      }
    }catch(e){
      toast("Couldn't save: "+e.message,"error");
    }
    setSaving(false);
  };
  const del=async()=>{
    const id=confirmDelete;
    setConfirmDelete(null);
    try{
      await sb.remove("transfers",id);
      setData(d=>d.filter(r=>r.id!==id));
      toast("Transfer deleted","success");
    }catch(e){toast("Couldn't delete: "+e.message,"error");}
  };
  // Pickup codes aren't loaded with the register; fetch this one to print it
  const reprint=r=>printInNewWindow(
    r.pickupCode ? buildTransferReceiptHTML(r)
      : sb.rpc("transfer_pickup_code",{p_id:r.id}).then(code=>buildTransferReceiptHTML({...r,pickupCode:code}))
  ).catch(e=>toast("Couldn't print the receipt: "+e.message,"error"));
  const openNew=()=>{setForm(emptyForm);setEditing(null);setErrors({});setShowForm(true);};
  const openEdit=r=>{setForm({...r,rate:r.rate??""});setEditing(r.id);setErrors({});setShowForm(true);};

  if(missing) return (
    <div>
      <PageHead title="Money transfers"/>
      <div className="panel"><div className="empty">
        <Icon name="transfer" size={44}/>
        <h3>Transfers aren't set up yet</h3>
        <p>An administrator needs to run the file <b>supabase/transfers.sql</b> once in the Supabase SQL editor. Reload this page afterwards.</p>
      </div></div>
    </div>
  );

  const q=search.toLowerCase();
  const filtered=data.filter(r=>[r.ref,r.senderName,r.receiverName,r.senderPhone,r.receiverPhone,r.senderOffice,r.receiverOffice].some(v=>String(v??"").toLowerCase().includes(q))&&(!waitingOnly||r.status==="Waiting"));
  const sum=summarizeTransfers(data);
  const waitingText=Object.entries(sum.waiting).map(([c,w])=>money(c,w.amount)).join(" and ");
  const waitingCount=Object.values(sum.waiting).reduce((n,w)=>n+w.count,0);
  const f=(k)=>({value:form[k]??"",onChange:e=>set(k,e.target.value)});

  return (
    <div>
      {confirmDelete&&<ConfirmModal title="Delete this transfer?" message="The transfer and its pickup code will be removed. This can't be undone." onConfirm={del} onCancel={()=>setConfirmDelete(null)}/>}
      {payingOut&&<PayOutDialog transfer={payingOut} onClose={()=>setPayingOut(null)} onPaid={row=>{setData(d=>d.map(r=>r.id===row.id?row:r));setPayingOut(null);toast(`${row.ref} paid out to ${row.collectorName||row.receiverName}`,"success");}}/>}
      {justSaved&&<SavedTransferDialog transfer={justSaved} onClose={()=>setJustSaved(null)}/>}
      <PageHead title="Money transfers" meta={waitingCount?<><strong>{waitingCount}</strong> waiting for pickup, <strong>{waitingText}</strong> to pay out</>:<>Nothing waiting for pickup</>}>
        <div className="segmented" role="group" aria-label="Status filter">
          <button type="button" aria-pressed={!waitingOnly} onClick={()=>setWaitingOnly(false)}>All</button>
          <button type="button" aria-pressed={waitingOnly} onClick={()=>setWaitingOnly(true)}>Waiting for pickup</button>
        </div>
        <div className="search-field">
          <Icon name="search" size={16}/>
          <input className="input" type="search" placeholder="Search name, phone, office or TRF number" aria-label="Search transfers" value={search} onChange={e=>setSearch(e.target.value)}/>
        </div>
        <button type="button" className="btn btn-primary" onClick={openNew} disabled={!can("create")} title={can("create")?undefined:"Your role can't create records"}><Icon name="plus" size={16}/>Send money</button>
      </PageHead>

      {filtered.length===0?(
        <RegisterEmpty icon="transfer" filtered={data.length>0} title="No transfers yet" body="Record money a customer sends, print their receipt, and pay it out when the receiver comes with the code."
          action={can("create")&&<button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16}/>Send money</button>}/>
      ):(
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th>Reference</th><th>Sender and receiver</th><th>Route</th><th className="r">Sent</th><th className="r">To pay out</th><th>Status</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{filtered.map(r=>{const owed=owedOf(r);return(
            <tr key={r.id}>
              <td><TagId>{r.ref}</TagId><div className="who-sub" style={{marginTop:4}}>{r.date||""}</div></td>
              <td className="tr-people"><div className="who" title={r.senderName}>{r.senderName||"—"}</div><div className="who-sub" title={r.receiverName}>to {r.receiverName||"—"}</div></td>
              <td><Route from={r.senderOffice} to={r.receiverOffice} icon="transfer"/></td>
              <td className="r amt">{money(r.sentCurrency,r.amountSent)}<div className="who-sub">fee {fmt(r.fee)}</div>{owed>OWED_EPS&&<div className="who-sub" style={{color:"var(--owed)",fontWeight:600}}>owes {fmt(owed)}</div>}</td>
              <td className="r amt" style={{fontWeight:600}}>{money(r.payoutCurrency,r.payoutAmount)}</td>
              <td><TransferStatus status={r.status}/></td>
              <td><div className="row-actions">
                {r.status==="Waiting"&&<button type="button" className="btn btn-secondary btn-sm" onClick={()=>setPayingOut(r)} disabled={!can("payout")} aria-label={`Pay out ${r.ref}`}>Pay out</button>}
                <button type="button" className="icon-btn" onClick={()=>reprint(r)} disabled={!can("payout")} aria-label={`Print receipt for ${r.ref}`} title={can("payout")?"Print receipt":"Your role can't print receipts"}><Icon name="print" size={16}/></button>
                <button type="button" className="icon-btn" onClick={()=>openEdit(r)} disabled={!can("edit")} aria-label={`Edit ${r.ref}`} title="Edit"><Icon name="edit" size={16}/></button>
                <button type="button" className="icon-btn danger" onClick={()=>setConfirmDelete(r.id)} disabled={!can("delete")||isKeptRecord(r)} aria-label={`Delete ${r.ref}`} title={isKeptRecord(r)?`A ${r.status.toLowerCase()} transfer is kept as the record of the money`:"Delete"}><Icon name="trash" size={16}/></button>
              </div></td>
            </tr>);})}</tbody>
          <tfoot><tr><td colSpan={7} style={{fontWeight:500,whiteSpace:"normal"}}>
            <span style={{fontWeight:700}}>Total{filtered.length!==data.length?` of ${filtered.length} shown`:""}</span>
            <span className="foot-fig">Sent <b>{perCurrency(filtered,r=>r.sentCurrency,r=>r.amountSent)}</b></span>
            <span className="foot-fig">Fees <b>{perCurrency(filtered,r=>r.sentCurrency,r=>r.fee)}</b></span>
            <span className="foot-fig">To pay out <b>{perCurrency(filtered,r=>r.payoutCurrency,r=>r.payoutAmount)}</b></span>
          </td></tr></tfoot>
        </table></div></div>
      )}

      {showForm&&(
        <Drawer title={editing?`Edit transfer ${form.ref}`:"Send money"} onClose={close}
          footer={<><PaySummary cur={form.sentCurrency} amount={totalDue(form)||""} amountPaid={form.amountPaid}/><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label={editing?"Save changes":"Save transfer"} form="transfer-form"/></>}>
          <form id="transfer-form" onSubmit={submit} noValidate>
            <datalist id="offices">{OFFICES.map(o=><option key={o} value={o}/>)}</datalist>
            <ErrorSummary errors={errors}/>
            <fieldset className="fieldset"><legend>Sender</legend><div className="fields">
              <Field id="tr-sname" label="Name" required error={errors.senderName} span><input {...ctl("tr-sname",errors.senderName)} autoComplete="off" {...f("senderName")}/></Field>
              <Field id="tr-sphone" label="Phone" error={errors.senderPhone}><input {...ctl("tr-sphone",errors.senderPhone)} type="tel" {...f("senderPhone")}/></Field>
              <Field id="tr-soffice" label="Sending office" required error={errors.senderOffice}><input {...ctl("tr-soffice",errors.senderOffice)} list="offices" {...f("senderOffice")}/></Field>
              <Field id="tr-date" label="Date" required error={errors.date}><input {...ctl("tr-date",errors.date)} type="date" {...f("date")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Receiver</legend><div className="fields">
              <Field id="tr-rname" label="Name" required error={errors.receiverName} span><input {...ctl("tr-rname",errors.receiverName)} autoComplete="off" {...f("receiverName")}/></Field>
              <Field id="tr-rphone" label="Phone" error={errors.receiverPhone}><input {...ctl("tr-rphone",errors.receiverPhone)} type="tel" {...f("receiverPhone")}/></Field>
              <Field id="tr-roffice" label="Collects at" required error={errors.receiverOffice} hint="Pick an office or type another place"><input {...ctl("tr-roffice",errors.receiverOffice)} list="offices" placeholder="Gambella" {...f("receiverOffice")}/></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Money</legend><div className="fields">
              <Field id="tr-amount" label={`Amount sent (${curName(form.sentCurrency)})`} required error={errors.amountSent}><input {...ctl("tr-amount",errors.amountSent)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountSent")}/></Field>
              <Field id="tr-scur" label="Sender pays in"><select {...ctl("tr-scur",null,"select")} {...f("sentCurrency")}>{CURRENCIES.map(c=><option key={c} value={c}>{curName(c)}</option>)}</select></Field>
              <Field id="tr-rate" label={sameCur?"Rate":`Rate (${curName(form.sentCurrency)} per 1 ${curName(form.payoutCurrency)})`} required={!sameCur} error={errors.rate} hint={sameCur?"Same currency, no exchange":undefined}>
                <input {...ctl("tr-rate",errors.rate)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} disabled={sameCur} value={sameCur?1:form.rate??""} onChange={e=>set("rate",e.target.value)}/>
              </Field>
              <Field id="tr-pcur" label="Receiver collects in"><select {...ctl("tr-pcur",null,"select")} {...f("payoutCurrency")}>{CURRENCIES.map(c=><option key={c} value={c}>{curName(c)}</option>)}</select></Field>
              <Field id="tr-payout" label={`Receiver collects (${curName(form.payoutCurrency)})`} required error={errors.payoutAmount} hint="Worked out from the rate; you can round it" span><input {...ctl("tr-payout",errors.payoutAmount)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("payoutAmount")}/></Field>
              <Field id="tr-fee" label={`Fee (${curName(form.sentCurrency)})`} error={errors.fee}><input {...ctl("tr-fee",errors.fee)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("fee")}/></Field>
              <Field id="tr-paid" label={`Sender paid (${curName(form.sentCurrency)})`} error={errors.amountPaid} hint="Leave blank if paid in full"><input {...ctl("tr-paid",errors.amountPaid)} type="number" min="0" inputMode="decimal" onKeyDown={blockSci} {...f("amountPaid")}/></Field>
              {editing&&<Field id="tr-status" label="Status" span hint={form.status==="Paid out"?`Paid out by ${form.paidOutBy||"staff"} to ${form.collectorName||"the receiver"}`:"Use Pay out in the register to hand over the money"}>
                <select {...ctl("tr-status",null,"select")} {...f("status")} disabled={form.status==="Paid out"}>
                  {(form.status==="Paid out"?["Paid out"]:["Waiting","Cancelled","Refunded"]).map(s=><option key={s} value={s}>{statusLabel(s)}</option>)}
                </select>
              </Field>}
              <Field id="tr-remarks" label="Remarks" span><input {...ctl("tr-remarks")} {...f("remarks")}/></Field>
            </div></fieldset>
          </form>
        </Drawer>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════
   INVOICES
══════════════════════════════════════════════ */
function Invoice({ cargo, tickets, bookings, toast, can }) {
  const [form,setForm]=useState({type:"cargo",refId:"",invDate:today(),dueDate:"",taxPct:0});
  const [issuing,setIssuing]=useState(false);
  const [preview,setPreview]=useState(null);
  const [invErrors, setInvErrors] = useState({});
  const set=(k,v)=>setForm(f=>({...f,[k]:v}));
  const allRecords={cargo,tickets,bookings};
  const refs={
    cargo:cargo.map(r=>({id:r.id,label:`${r.receivingDate||""}  ${r.senderName} to ${r.receiverName} (${r.description||"cargo"})`})),
    tickets:tickets.map(r=>({id:r.id,label:`#${r.ticketNo}  ${r.passengerName}, ${r.from} to ${r.to}`})),
    bookings:bookings.map(r=>({id:r.id,label:`${r.bookingId}  ${r.passengerName}, ${r.from} to ${r.to}`})),
  };
  const buildPreview=()=>{
    const rec=allRecords[form.type].find(r=>r.id===form.refId);
    if(!rec){toast("Choose a record to invoice","error");return null;}
    let lines=[],bill={},amount=0,method="";
    if(form.type==="cargo"){
      bill={name:rec.senderName,phone:rec.senderContact,route:`${rec.senderLocation||""} to ${rec.receiverLocation||""}`};
      lines=[{desc:rec.description,date:rec.receivingDate,wt:rec.unitKg,unitPrice:rec.unitPrice,qty:rec.qty,amount:rec.amount}];
      amount=Number(rec.amount||0);method=rec.paymentMethod;
    }else if(form.type==="tickets"){
      bill={name:rec.passengerName,phone:rec.phone,route:`${rec.from} to ${rec.to}`};
      lines=[{desc:`Flight ticket, ${rec.from} to ${rec.to}`,date:rec.date,wt:rec.weightKg,unitPrice:rec.fees,qty:1,amount:rec.fees}];
      amount=Number(rec.fees||0);
    }else{
      bill={name:rec.passengerName,phone:rec.phone,route:`${rec.from} to ${rec.to}`};
      lines=[{desc:`Flight fare, ${rec.seatClass}`,date:rec.bookingDate,wt:rec.luggageKg,unitPrice:rec.fare,qty:1,amount:rec.fare},{desc:"Taxes and fees",date:rec.bookingDate,wt:"—",unitPrice:rec.taxes,qty:1,amount:rec.taxes}];
      amount=Number(rec.total||0);
    }
    const tax=amount*(parseFloat(form.taxPct)/100||0);
    const currency=form.type==="cargo"?"SSP":"$";
    return{...form,bill,lines,subtotal:amount,tax,grand:amount+tax,currency,method};
  };
  const generate = async (ev) => {
    ev && ev.preventDefault();
    if (issuing) return;
    const e = {};
    if (!form.invDate) e.invDate = "Enter the invoice date";
    if (!form.refId) e.refId = "Choose a record";
    const taxNum = parseFloat(form.taxPct);
    if (form.taxPct !== "" && (isNaN(taxNum) || taxNum < 0 || taxNum > 100)) e.taxPct = "Use a number from 0 to 100";
    if (form.dueDate && form.invDate && form.dueDate < form.invDate) e.dueDate = "Due date can't be before the invoice date";
    setInvErrors(e);
    if (Object.keys(e).length > 0) return;
    const p = buildPreview();
    if (!p) return;
    setIssuing(true);
    try {
      const row = await sb.rpc("issue_invoice", {
        p_record_type: form.type, p_record_id: form.refId, p_invoice_date: form.invDate, p_due_date: form.dueDate || null,
        p_tax_pct: parseFloat(form.taxPct) || 0, p_currency: p.currency, p_subtotal: p.subtotal, p_tax: p.tax, p_total: p.grand,
      });
      const invNo = (Array.isArray(row) ? row[0] : row)?.invoice_no;
      if (!invNo) throw new Error("The database didn't return an invoice number. Try again.");
      setPreview({...p, invNo});
      toast(`Invoice ${invNo} created`, "success");
    } catch (err) {
      toast(isMissingFunction(err.message) ? INVOICES_NOT_SET_UP : "Couldn't create the invoice: " + err.message, "error");
    }
    setIssuing(false);
  };

  return (
    <div>
      <PageHead title="Invoices" meta="Make a printable invoice from any cargo entry, ticket or booking."/>
      <div className="invoice-layout">
        <form className="panel panel-body invoice-form" onSubmit={generate} noValidate>
          <div className="fields">
            <Field id="i-type" label="Invoice for" span>
              <select {...ctl("i-type",null,"select")} value={form.type} onChange={e=>setForm(f=>({...f,type:e.target.value,refId:""}))}>
                <option value="cargo">Cargo entry</option><option value="tickets">Ticket</option><option value="bookings">Booking</option>
              </select>
            </Field>
            <Field id="i-ref" label="Record" required error={invErrors.refId} span>
              <select {...ctl("i-ref",invErrors.refId,"select")} value={form.refId} onChange={e=>set("refId",e.target.value)}>
                <option value="">{refs[form.type].length?"Choose a record":"No records of this type yet"}</option>
                {refs[form.type].map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </Field>
            <Field id="i-no" label="Invoice number" hint="Given by the database when you create the invoice, so no two invoices share a number" span><input {...ctl("i-no")} value={preview?.invNo ? `Last created: ${preview.invNo}` : "Assigned on create"} readOnly aria-readonly="true"/></Field>
            <Field id="i-date" label="Invoice date" error={invErrors.invDate}><input {...ctl("i-date",invErrors.invDate)} type="date" value={form.invDate} onChange={e=>set("invDate",e.target.value)}/></Field>
            <Field id="i-due" label="Due date" error={invErrors.dueDate}><input {...ctl("i-due",invErrors.dueDate)} type="date" value={form.dueDate} onChange={e=>set("dueDate",e.target.value)}/></Field>
            <Field id="i-tax" label="Tax (%)" error={invErrors.taxPct}><input {...ctl("i-tax",invErrors.taxPct)} type="number" min="0" max="100" onKeyDown={blockSci} value={form.taxPct} onChange={e=>set("taxPct",e.target.value)}/></Field>
          </div>
          <button type="submit" className="btn btn-primary btn-block" style={{marginTop:20}} disabled={issuing || !can("create")} title={can("create")?undefined:"Your role can't create invoices"}>{issuing ? <span className="spinner" aria-hidden="true"/> : <Icon name="invoice" size={16}/>}{issuing ? "Creating…" : "Create invoice"}</button>
        </form>

        {preview ? (
          <div className="paper-stage">
            {/* buildInvoiceHTML escapes every record value, so this is safe to inject */}
            <div dangerouslySetInnerHTML={{__html: buildInvoiceHTML(preview)}}/>
            <div className="paper-actions"><button type="button" className="btn btn-primary" onClick={()=>printInNewWindow(buildInvoiceHTML(preview))}><Icon name="print" size={16}/>Print invoice</button></div>
          </div>
        ) : (
          <div className="panel"><div className="empty"><Icon name="invoice" size={44}/><h3>No invoice yet</h3><p>Choose a record on the left and create the invoice. A preview appears here.</p></div></div>
        )}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════
   REPORTS
   SSP (cargo) and USD (travel) are never added together.
══════════════════════════════════════════════ */
function Reports({ cargo, tickets, bookings, transfers = [], transfersMissing }) {
  const TRANSACTION_TARGET = 50;
  const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
  const line = (rows, amt) => ({ count: rows.length, billed: sum(rows, r => Number(amt(r)||0)), paid: sum(rows, r => calcPaid(amt(r), r.amountPaid)) });
  const c = line(cargo, r => r.amount), t = line(tickets, r => r.fees), b = line(bookings, r => r.total);
  const travel = { count: t.count + b.count, billed: t.billed + b.billed, paid: t.paid + b.paid };
  const txns = cargo.length + tickets.length + bookings.length;

  const kpis = [
    { name:"Cargo revenue", cur:"SSP", actual:c.billed, target:15000000, owner:"Operations" },
    { name:"Ticket revenue", cur:"$", actual:t.billed, target:5000000, owner:"Ticketing" },
    { name:"Booking revenue", cur:"$", actual:b.billed, target:3000000, owner:"Booking" },
    { name:"Travel revenue", cur:"$", actual:travel.billed, target:20000000, owner:"Finance" },
    { name:"Transactions", cur:"", actual:txns, target:TRANSACTION_TARGET, owner:"All departments" },
  ];
  const fmtK = (k, n) => k.cur ? money(k.cur, n) : fmt(n);
  const row = (label, cur, l, strong) => {
    const owed = l.billed - l.paid;
    return (
      <tr key={label} style={strong?{fontWeight:700}:undefined}>
        <td className={strong?"":"who"}>{label}</td>
        <td className="r amt">{l.count}</td>
        <td className="r amt">{money(cur, l.billed)}</td>
        <td className="r amt">{money(cur, l.paid)}</td>
        <td className={`r amt ${owed>OWED_EPS?"owed":"settled"}`}>{money(cur, owed)}</td>
      </tr>
    );
  };

  return (
    <div>
      <PageHead title="Reports" meta={`Figures as of ${new Date().toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric"})}`}>
        <button type="button" className="btn btn-secondary" onClick={()=>window.print()}><Icon name="print" size={16}/>Print report</button>
      </PageHead>
      <div className="report-grid">
        <section className="panel">
          <div className="panel-head"><h2 className="panel-title">Revenue by line of business</h2><span className="panel-note">Cargo is in SSP, travel in USD</span></div>
          <div className="table-wrap" style={{marginTop:14}}><table>
            <thead><tr><th>Line</th><th className="r">Records</th><th className="r">Billed</th><th className="r">Collected</th><th className="r">Still owed</th></tr></thead>
            <tbody>
              {row("Cargo", "SSP", c)}
              {row("Tickets", "$", t)}
              {row("Bookings", "$", b)}
            </tbody>
            <tfoot><tr><td>Travel total (USD)</td><td className="r">{travel.count}</td><td className="r">{money("$",travel.billed)}</td><td className="r">{money("$",travel.paid)}</td><td className="r" style={travel.billed-travel.paid>OWED_EPS?{color:"var(--owed)"}:undefined}>{money("$",travel.billed-travel.paid)}</td></tr></tfoot>
          </table></div>
        </section>

        <section className="panel">
          <div className="panel-head"><h2 className="panel-title">Money transfers</h2><span className="panel-note">Fees are Perwaani's income; the rest belongs to customers</span></div>
          {transfersMissing ? <p className="muted" style={{marginTop:14}}>Transfers aren't set up yet. See the Transfers page.</p> : (
          <div className="table-wrap" style={{marginTop:14}}><table>
            <thead><tr><th>Status</th><th className="r">Transfers</th><th className="r">Customers sent</th><th className="r">Receivers collect</th><th className="r">Fees</th></tr></thead>
            <tbody>{TRANSFER_STATUSES.map(st => {
              const rows = transfers.filter(r => r.status === st);
              return (
                <tr key={st}>
                  <td className="who">{statusLabel(st)}</td>
                  <td className="r amt">{rows.length}</td>
                  <td className="r amt">{perCurrency(rows, r=>r.sentCurrency, r=>r.amountSent)}</td>
                  <td className="r amt">{perCurrency(rows, r=>r.payoutCurrency, r=>r.payoutAmount)}</td>
                  <td className="r amt">{st==="Cancelled"||st==="Refunded" ? <span className="muted">not earned</span> : perCurrency(rows, r=>r.sentCurrency, r=>r.fee)}</td>
                </tr>
              );
            })}</tbody>
            <tfoot><tr><td>Senders still owe</td><td colSpan={4} className="r" style={{whiteSpace:"normal"}}>{(()=>{const o=summarizeTransfers(transfers).owed;const parts=Object.entries(o).map(([c,v])=>money(c,v));return parts.length?<span style={{color:"var(--owed)"}}>{parts.join(" and ")}</span>:"Nothing";})()}</td></tr></tfoot>
          </table></div>)}
        </section>

        <section className="panel">
          <div className="panel-head"><h2 className="panel-title">Targets</h2></div>
          <div className="table-wrap" style={{marginTop:14}}><table>
            <thead><tr><th>Measure</th><th className="r">Actual</th><th className="r">Target</th><th className="r">Gap</th><th>Achieved</th><th>Owner</th></tr></thead>
            <tbody>{kpis.map(k=>{
              const pct = k.target>0 ? (k.actual/k.target)*100 : 0;
              const gap = k.actual - k.target;
              return (
                <tr key={k.name}>
                  <td className="who">{k.name}</td>
                  <td className="r amt">{fmtK(k, k.actual)}</td>
                  <td className="r amt muted">{fmtK(k, k.target)}</td>
                  <td className={`r amt ${gap<0?"owed":""}`} style={gap>=0?{color:"var(--paid)"}:undefined}>{gap<0?"\u2212":"+"}{fmtK(k, Math.abs(gap))}</td>
                  <td><div className="kpi-meter"><div className="meter neutral" role="img" aria-label={`${pct.toFixed(1)}% of target`}><span style={{width:`${Math.min(100,pct)}%`,background:pct>=100?"var(--paid)":undefined}}/></div><span className="num">{pct.toFixed(1)}%</span></div></td>
                  <td className="muted">{k.owner}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </section>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════
   APP SHELL
══════════════════════════════════════════════ */
const NAV = [
  { group:"Operations", items:[{ id:"dashboard", label:"Dashboard", icon:"dashboard" }] },
  { group:"Registers", items:[
    { id:"cargo", label:"Cargo", icon:"cargo" },
    { id:"ticketing", label:"Tickets", icon:"ticket" },
    { id:"bookings", label:"Bookings", icon:"booking" },
    { id:"transfers", label:"Transfers", icon:"transfer" },
  ]},
  { group:"Finance", items:[
    { id:"invoice", label:"Invoices", icon:"invoice" },
    { id:"reports", label:"Reports", icon:"report" },
  ]},
  { group:"Admin", admin:true, items:[{ id:"users", label:"Users", icon:"users" }] },
];
const TITLES = { dashboard:"Dashboard", cargo:"Cargo", ticketing:"Tickets", bookings:"Bookings", transfers:"Transfers", invoice:"Invoices", reports:"Reports", users:"Users" };

export default function App() {
  const [session, setSession] = useState(()=>getSession());
  const [page,setPage]        = useState("dashboard");
  const isMobile              = useIsMobile(768);
  const [theme, toggleTheme]  = useTheme();
  const [sideExpanded, setSideExpanded]     = useState(true);
  const [mobileSideOpen, setMobileSideOpen] = useState(false);
  const [cargo,setCargo]      = useState([]);
  const [tickets,setTickets]  = useState([]);
  const [bookings,setBookings]= useState([]);
  const [transfers,setTransfers]= useState([]);
  const [transfersMissing,setTransfersMissing]= useState(false);
  const [loading,setLoading]  = useState(true);
  const [dbError,setDbError]  = useState(null);
  const [toast,setToast]      = useState(null);
  const showToast = useCallback((msg,type="success")=>setToast({msg,type,key:Date.now()}),[]);
  const closeToast = useCallback(()=>setToast(null),[]);

  // Silent token refresh updates state without reloading the page
  useEffect(() => {
    const handler = (e) => setSession(e.detail);
    window.addEventListener("pw-session-refreshed", handler);
    return () => window.removeEventListener("pw-session-refreshed", handler);
  }, []);

  // Refresh the token 5 minutes before it expires
  useEffect(() => {
    if (!session?.expiresAt) return;
    const refreshIn = session.expiresAt - Date.now() - 5 * 60 * 1000;
    if (refreshIn <= 0) { refreshSession(); return; }
    const t = setTimeout(() => refreshSession(), refreshIn);
    return () => clearTimeout(t);
  }, [session]);

  // Note: this only hides controls. The database must enforce the same rules (see AUDIT.md).
  const can = (action) => {
    const r = session?.role;
    if (r==="admin")   return true;
    if (r==="manager") return action!=="delete" && action!=="manage_users";
    if (r==="staff")   return action==="view" || action==="create" || action==="payout";
    return action==="view";
  };

  const handleLogin  = (s) => { setSession(s); };
  const handleLogout = async () => {
    if (session?.token) await auth.signOut(session.token).catch(()=>{});
    clearSession(); setSession(null);
  };

  const handleMenuToggle = () => isMobile ? setMobileSideOpen(p => !p) : setSideExpanded(p => !p);
  useEffect(() => { if (!isMobile) setMobileSideOpen(false); }, [isMobile]);
  useEffect(() => {
    if (!mobileSideOpen) return;
    const onKey = e => e.key === "Escape" && setMobileSideOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileSideOpen]);

  // Session-scoped data load. Keyed on the user, not the whole session object,
  // so a silent token refresh doesn't reload every table.
  const userId = session?.userId;
  useEffect(()=>{
    if (!userId) return;
    setLoading(true); setDbError(null);
    Promise.all([
      sb.select("cargo").then(r=>r.map(fromDB.cargo)),
      sb.select("tickets").then(r=>r.map(fromDB.tickets)),
      sb.select("bookings").then(r=>r.map(fromDB.bookings)),
      // Transfers are loaded on their own: until supabase/transfers.sql has been
      // run the table doesn't exist, and that mustn't stop the rest of the app.
      sb.select("transfers","",TRANSFER_COLUMNS).then(r=>({ rows:r.map(transferFromDB) }), e=>({ error:e })),
    ]).then(([c,t,b,tr])=>{
      setCargo(c);setTickets(t);setBookings(b);
      if (tr.rows) { setTransfers(tr.rows); setTransfersMissing(false); }
      else if (/PGRST205|42P01|does not exist|Could not find the table/.test(tr.error.message)) setTransfersMissing(true);
      else throw tr.error;
      setLoading(false);
    })
    .catch(e=>{setDbError(e.message);setLoading(false);});
  },[userId]);

  useEffect(() => { document.title = session ? `${TITLES[page] || "Perwaani"} | Perwaani` : "Sign in | Perwaani"; }, [page, session]);

  if (!session) return <LoginScreen onLogin={handleLogin}/>;

  const isAdmin = session.role==="admin";
  const navigate = id => { setPage(id); if (isMobile) setMobileSideOpen(false); };
  const railClass = ["rail", isMobile ? (mobileSideOpen ? "open" : "") : (sideExpanded ? "" : "collapsed")].filter(Boolean).join(" ");
  const railHidden = isMobile && !mobileSideOpen;
  const displayName = session.fullName || session.email || "User";

  return (
    <div className="app">
      <div className={`rail-scrim${mobileSideOpen?" visible":""}`} onClick={()=>setMobileSideOpen(false)} aria-hidden="true"/>
      <aside className={railClass} id="main-nav" inert={railHidden ? true : undefined} aria-label="Main navigation">
        <div className="rail-brand">
          <img className="rail-logo" src={`${process.env.PUBLIC_URL}/logo.png`} alt="Perwaani"/>
          <div className="rail-text"><div className="rail-name">PERWAANI</div><div className="rail-sub">Cargo and travel</div></div>
        </div>
        <nav className="rail-nav">
          {NAV.filter(g => !g.admin || isAdmin).map(g => (
            <div key={g.group} style={{display:"contents"}}>
              <div className="rail-group">{g.group}</div>
              {g.items.map(n => (
                <button type="button" key={n.id} className="rail-item" data-label={n.label}
                  aria-current={page===n.id ? "page" : undefined}
                  aria-label={!isMobile && !sideExpanded ? n.label : undefined}
                  onClick={()=>navigate(n.id)}>
                  <Icon name={n.icon} size={18}/><span className="rail-label">{n.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="rail-foot">
          <div className="rail-user" title={displayName}>
            <div className="avatar" aria-hidden="true">{displayName[0].toUpperCase()}</div>
            <div className="rail-text" style={{minWidth:0}}>
              <div className="rail-user-name">{displayName}</div>
              <div className="rail-user-role">{roleLabel(session.role)}</div>
            </div>
          </div>
          <button type="button" className="rail-signout" onClick={handleLogout} aria-label="Sign out"><Icon name="logout" size={16}/><span className="rail-label">Sign out</span></button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-title">
            <button type="button" className="icon-btn" onClick={handleMenuToggle}
              aria-label={isMobile ? "Open menu" : (sideExpanded ? "Collapse menu" : "Expand menu")}
              aria-controls="main-nav" aria-expanded={isMobile ? mobileSideOpen : sideExpanded}>
              <Icon name="menu" size={20}/>
            </button>
            <div className="page-title">{TITLES[page] || page}</div>
          </div>
          <div className="topbar-search"><GlobalSearch onNavigate={navigate}/></div>
          <div className="topbar-tools">
            <span className={`status-dot${dbError?" error":""}`} title={dbError?"Can't reach the database":"Connected to the database"}>
              <span>{dbError ? "Offline" : "Live"}</span>
            </span>
            <span className="topbar-date">{new Date().toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric"})}</span>
            <button type="button" className="theme-switch" onClick={toggleTheme} aria-label={theme==="dark"?"Switch to light mode":"Switch to dark mode"} title={theme==="dark"?"Light mode":"Dark mode"}>
              <Icon name={theme==="dark"?"sun":"moon"} size={16}/>
            </button>
          </div>
        </header>

        <main className="content">
          {loading ? (
            <div className="loading" role="status"><span className="spinner" aria-hidden="true"/><span>Loading records…</span></div>
          ) : dbError ? (
            <div className="panel error-panel" role="alert">
              <h2>Couldn't load your records</h2>
              <p className="muted">Check the internet connection, then reload the page. If it keeps happening, send this message to your administrator:</p>
              <code>{dbError}</code>
              <button type="button" className="btn btn-primary" style={{marginTop:16}} onClick={()=>window.location.reload()}>Reload</button>
            </div>
          ) : (
            <>
              {page==="dashboard" && <Dashboard cargo={cargo} tickets={tickets} bookings={bookings} transfers={transfers} transfersMissing={transfersMissing} onNavigate={navigate}/>}
              {page==="cargo"     && <CargoRegister data={cargo}    setData={setCargo}    toast={showToast} can={can}/>}
              {page==="ticketing" && <Ticketing     data={tickets}  setData={setTickets}  toast={showToast} can={can}/>}
              {page==="bookings"  && <Bookings      data={bookings} setData={setBookings} toast={showToast} can={can}/>}
              {page==="transfers" && <Transfers     data={transfers} setData={setTransfers} toast={showToast} can={can} missing={transfersMissing}/>}
              {page==="invoice"   && <Invoice cargo={cargo} tickets={tickets} bookings={bookings} toast={showToast} can={can}/>}
              {page==="reports"   && <Reports cargo={cargo} tickets={tickets} bookings={bookings} transfers={transfers} transfersMissing={transfersMissing}/>}
              {page==="users"     && isAdmin && <UserManagement session={session} toast={showToast}/>}
            </>
          )}
        </main>
      </div>
      {toast && <Toast key={toast.key} msg={toast.msg} type={toast.type} onClose={closeToast}/>}
    </div>
  );
}
