import { useCallback, useEffect, useRef, useState } from "react";
import { Icon, PageHead } from "../components/ui";
import { fmt, niceDate } from "../lib/format";
import { useDebounce } from "../lib/hooks";
import { sb, searchTerm } from "../lib/supabase";


/* ══════════════════════════════════════════════
   HISTORY  (Admin only)
   Written by the database itself (supabase/audit-fixes.sql): who added,
   changed or deleted which record, and what it said before.
══════════════════════════════════════════════ */
const REGISTERS = [
  { id:"", label:"All" }, { id:"cargo", label:"Cargo" }, { id:"bookings", label:"Bookings" },
  { id:"tickets", label:"Older tickets" }, { id:"flights", label:"Flights" }, { id:"transfers", label:"Transfers" }, { id:"customers", label:"Customers" }, { id:"app_users", label:"Users" },
];
const KIND = { cargo:"Cargo", bookings:"Booking", tickets:"Ticket", flights:"Flight", transfers:"Transfer", customers:"Customer", app_users:"User account" };
const TONE = { added:"paid", changed:"info", deleted:"owed", viewed:"neutral", refused:"owed" };
const PAGE = 50;

// Column names in words; any other column reads as its own name ("sender_name" -> "Sender name")
const NAMES = {
  amount_paid:"Amount paid", unit_kg:"Weight (kg)", qty:"Quantity", from_location:"From", to_location:"To",
  fees:"Fee", id_passport:"ID or passport", hire_usd:"Plane hire ($)", other_costs_usd:"Other costs ($)",
  rate_ssp_per_usd:"Rate (SSP per $1)", flight_id:"Flight", description:"Item", flight_no:"Flight number",
};
export const fieldName = k => NAMES[k] || (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ");

export function showValue(k, v) {
  if (v === null || v === undefined || v === "") return "blank";
  if (k === "flight_id") return "on a flight";
  if (typeof v === "number") return fmt(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return niceDate(v);
  return String(v);
}

const SKIP = new Set(["id", "from_booking", "spec"]);
export function changesOf(row) {
  const from = row.old_values || {}, to = row.new_values || {};
  if (row.action === "changed") return Object.keys(from).filter(k => !SKIP.has(k)).map(k => ({ k, from: showValue(k, from[k]), to: showValue(k, to[k]) }));
  const only = row.action === "deleted" ? from : to;
  return Object.keys(only).filter(k => !SKIP.has(k) && only[k] !== null && only[k] !== "").map(k => ({ k, to: showValue(k, only[k]) }));
}

const when = at => new Date(at).toLocaleString("en-GB", { day:"numeric", month:"short", year:"numeric", hour:"2-digit", minute:"2-digit" });

function Changes({ row }) {
  if (row.action === "viewed") return <span className="who-sub">Looked up the pickup code</span>;
  if (row.action === "refused") return <span className="who-sub">Wrong pickup code, try {row.new_values?.wrong_codes} of 5{row.new_values?.wrong_codes >= 5 && ". Payouts paused for 15 minutes"}</span>;
  const list = changesOf(row);
  const items = <ul className="hist-list">{list.map(c => <li key={c.k}><span>{fieldName(c.k)}</span> {c.from !== undefined && <><s>{c.from}</s> <span className="sr-only">changed to</span> </>}<b>{c.to}</b></li>)}</ul>;
  if (row.action === "changed" && list.length <= 4) return items;
  return <details className="hist-more"><summary>{row.action === "changed" ? `${list.length} changes` : row.action === "deleted" ? "What it said" : "Details"}</summary>{items}</details>;
}

export function History() {
  const [register, setRegister] = useState(""), [search, setSearch] = useState("");
  const [rows, setRows] = useState([]), [more, setMore] = useState(false);
  const [state, setState] = useState({ loading: true, error: "" });
  const term = searchTerm(useDebounce(search, 350));
  const latest = useRef(0);

  const load = useCallback(async before => {
    const turn = ++latest.current;
    setState({ loading: true, error: "" });
    const like = `*${encodeURIComponent(term)}*`;
    try {
      const page = await sb.query(`change_log?order=id.desc&limit=${PAGE}`
        + (register ? `&table_name=eq.${register}` : "") + (before ? `&id=lt.${before}` : "")
        + (term ? `&or=(label.ilike.${like},user_name.ilike.${like})` : ""));
      if (turn !== latest.current) return;   // the filter has changed since
      setRows(list => before ? [...list, ...page] : page);
      setMore(page.length === PAGE);
      setState({ loading: false, error: "" });
    } catch (e) {
      if (turn === latest.current) setState({ loading: false, error: e.message });
    }
  }, [register, term]);
  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <PageHead title="History" meta="Who added, changed or deleted a record. Only admins see this page.">
        <div className="search-field">
          <Icon name="search" size={16}/>
          <input className="input" type="search" placeholder="Search a record or staff name" aria-label="Search history" value={search} onChange={e=>setSearch(e.target.value)}/>
        </div>
      </PageHead>
      <div className="segmented hist-filter" role="group" aria-label="Register">
        {REGISTERS.map(r => <button key={r.id} type="button" aria-pressed={register===r.id} onClick={()=>setRegister(r.id)}>{r.label}</button>)}
      </div>
      {state.error ? (
        <div className="panel"><div className="empty" role="alert"><Icon name="alert" size={44}/><h3>Couldn&rsquo;t load the history</h3><p>{state.error}</p><button type="button" className="btn btn-secondary" onClick={()=>load()}>Try again</button></div></div>
      ) : rows.length === 0 ? (
        <div className="panel">{state.loading ? <div className="loading" role="status"><span className="spinner" aria-hidden="true"/><span>Loading history…</span></div>
          : <div className="empty"><Icon name="history" size={44}/><h3>{term||register ? "Nothing matches" : "Nothing recorded yet"}</h3><p>{term||register ? "Try another name or register." : "Every change made from now on appears here."}</p></div>}</div>
      ) : (
        <div className="panel"><div className="table-wrap"><table className="hist folds">
          <thead><tr><th>When and who</th><th>Record</th><th className="c-ph">What changed</th></tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.id}>
              <td><div className="who">{r.user_name}</div><div className="who-sub">{when(r.at)}</div></td>
              <td><div className="who">{r.label || r.record_id}</div><div className="tag-row"><span className="who-sub">{KIND[r.table_name] || r.table_name}</span><span className={`pill ${TONE[r.action]}`}>{r.action}</span></div><div className="s-ph"><Changes row={r}/></div></td>
              <td className="c-ph"><Changes row={r}/></td>
            </tr>))}</tbody>
        </table></div>
        {more && <div className="hist-foot"><button type="button" className="btn btn-secondary" disabled={state.loading} onClick={()=>load(rows[rows.length-1].id)}>{state.loading ? "Loading…" : "Show older"}</button></div>}
        </div>
      )}
    </div>
  );
}
