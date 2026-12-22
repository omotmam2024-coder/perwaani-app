import { useState } from "react";
import { ConfirmModal, Drawer, Field, Icon, PageHead, SaveButton, ctl } from "../components/ui";
import { fmt, uid } from "../lib/format";
import { flightFromDB, flightLoad, flightProfit, flightToDB, loadCandidates, unflown } from "../lib/flights";
import { sb } from "../lib/supabase";
import { V } from "../lib/validate";
import { printFlightSheet } from "../print/flightSheet";

const KINDS = [
  { key: "cargo", label: "Cargo", dateKey: "receivingDate", amountKey: "amount", cur: "SSP" },
  { key: "tickets", label: "Tickets", dateKey: "date", amountKey: "fees", cur: "$" },
  { key: "bookings", label: "Bookings", dateKey: "bookingDate", amountKey: "total", cur: "$" },
];

// $ amounts: two decimals only when not whole
export const usd = n => {
  const v = Number(n) || 0;
  const r = Math.round(v * 100) / 100;
  if (r === 0) return "$0";
  const s = Math.abs(r).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(r) ? 0 : 2, maximumFractionDigits: 2 });
  return `${r < 0 ? "-" : ""}$${s}`;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const niceDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ""); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "—"; };
const loadText = p => { const n = p.counts.tickets + p.counts.bookings; return `${p.counts.cargo} cargo · ${plural(n, "passenger", "passengers")}`; };
const ssp = n => `SSP ${fmt(n)}`;

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const itemName = {
  cargo: x => `${x.senderName || "—"} → ${x.receiverName || "—"} · ${x.description || ""}`,
  tickets: x => `#${x.ticketNo ?? ""} ${x.passengerName || ""} ${x.from || ""}→${x.to || ""}`,
  bookings: x => `${x.bookingId || ""} ${x.passengerName || ""}`,
};

const ProfitPill = ({ profit }) => profit.profitUsd == null
  ? <span className="pill partial">Rate needed</span>
  : <span className={`pill ${profit.profitUsd >= 0 ? "paid" : "owed"}`}>{usd(profit.profitUsd)}</span>;

function LoadGroup({ kind, items, selected, onToggle, onToggleAll }) {
  const n = items.filter(x => selected.has(x.id)).length;
  const all = items.length > 0 && n === items.length;
  return (
    <div className="fl-group">
      <div className="fl-group-head">
        <label className="fl-check"><input type="checkbox" checked={all} disabled={!items.length} onChange={() => onToggleAll(!all)} aria-label={`Select all ${kind.label.toLowerCase()}`} /><b>{kind.label}</b></label>
        <span className="who-sub">{n} of {items.length} selected</span>
      </div>
      {items.length === 0 ? <p className="who-sub fl-none">Nothing waiting.</p> : (
        <div className="fl-list">
          {items.map(x => (
            <label key={x.id} className="fl-item">
              <input type="checkbox" checked={selected.has(x.id)} onChange={() => onToggle(x.id)} />
              <span className="who-sub">{x[kind.dateKey] || "—"}</span>
              <span className="fl-name">{itemName[kind.key](x)}</span>
              <span className="amt">{kind.cur === "SSP" ? ssp(x[kind.amountKey]) : usd(x[kind.amountKey])}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export function Flights({ flights, cargo, tickets, bookings, setFlights, setCargo, setTickets, setBookings, toast, can, missing, loadError, userName }) {
  const data = { cargo, tickets, bookings };
  const setters = { cargo: setCargo, tickets: setTickets, bookings: setBookings };
  const emptyDraft = () => ({ id: null, flightDate: localToday(), route: "Juba → Pochalla", operator: "", hireUsd: "", otherCostsUsd: "", otherCostsNote: "", rateSspPerUsd: "" });
  const [showForm, setShowForm] = useState(false), [draft, setDraft] = useState(emptyDraft);
  const [sel, setSel] = useState({ cargo: new Set(), tickets: new Set(), bookings: new Set() });
  const [saving, setSaving] = useState(false), [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null), [dateError, setDateError] = useState(""), [costErrors, setCostErrors] = useState({});

  if (missing) return (
    <div>
      <PageHead title="Flights" meta="Plane hire, load and profit" />
      <div className="panel"><div className="empty">
        <Icon name="plane" size={44} />
        <h3>Not set up yet</h3>
        <p>Flights aren't set up yet. An administrator needs to run supabase/flights.sql.</p>
      </div></div>
    </div>
  );

  if (loadError) return (
    <div>
      <PageHead title="Flights" meta="Plane hire, load and profit" />
      <div className="panel"><div className="empty"><Icon name="alert" size={44} /><h3>Couldn't load flights</h3><p>{loadError}</p></div></div>
    </div>
  );

  const set = (k, v) => { setDraft(d => ({ ...d, [k]: v })); if (k === "flightDate") setDateError(""); if (k === "hireUsd" || k === "otherCostsUsd") setCostErrors(e => ({ ...e, [k]: "" })); };
  const openNew = () => { setDraft(emptyDraft()); setSel({ cargo: new Set(), tickets: new Set(), bookings: new Set() }); setSaved(false); setDateError(""); setCostErrors({}); setShowForm(true); };
  const openEdit = f => {
    const l = flightLoad(f, data);
    setDraft({ ...f, hireUsd: f.hireUsd || "", otherCostsUsd: f.otherCostsUsd || "", rateSspPerUsd: f.rateSspPerUsd ?? "" });
    setSel({ cargo: new Set(l.cargo.map(x => x.id)), tickets: new Set(l.tickets.map(x => x.id)), bookings: new Set(l.bookings.map(x => x.id)) });
    setSaved(true); setDateError(""); setCostErrors({}); setShowForm(true);
  };
  const close = () => setShowForm(false);

  const cands = loadCandidates(draft, data);
  const chosen = {};
  KINDS.forEach(k => { chosen[k.key] = cands[k.key].filter(x => sel[k.key].has(x.id)); });
  const live = flightProfit(draft, chosen);
  // ticked items dated after the flight are no longer candidates, so they would not be saved
  const hidden = KINDS.reduce((n, k) => { const ids = new Set(cands[k.key].map(x => x.id)); return n + [...sel[k.key]].filter(id => !ids.has(id)).length; }, 0);

  const toggle = (k, id) => setSel(s => { const n = new Set(s[k]); n.has(id) ? n.delete(id) : n.add(id); return { ...s, [k]: n }; });
  const toggleAll = (k, on) => setSel(s => ({ ...s, [k]: on ? new Set(cands[k].map(x => x.id)) : new Set() }));

  const submit = async ev => {
    ev && ev.preventDefault();
    if (saving) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.flightDate || "")) { setDateError("Enter the flight date"); return; }
    const ce = { hireUsd: V.nonNegNum(draft.hireUsd) || "", otherCostsUsd: V.nonNegNum(draft.otherCostsUsd) || "" };
    setCostErrors(ce);
    if (ce.hireUsd || ce.otherCostsUsd) return;
    setSaving(true);
    let id = draft.id;
    try {
      const row = flightToDB({ ...draft, id: id || uid("FLT") });
      if (id) {
        await sb.update("flights", id, row);
      } else {
        id = row.id;
        const res = await sb.insert("flights", row);
        const first = Array.isArray(res) ? res[0] : res;
        if (first) Object.assign(row, first);
      }
      const f = flightFromDB(row);
      setFlights(list => list.some(x => x.id === id) ? list.map(x => x.id === id ? f : x) : [f, ...list]);
      setDraft(d => ({ ...d, id }));
      setSaved(true);
    } catch (e) {
      toast("Couldn't save the flight: " + e.message, "error");
      setSaving(false);
      return;
    }
    try {
      const ids = {};
      KINDS.forEach(k => { ids[k.key] = chosen[k.key].map(x => x.id); });
      await sb.rpc("set_flight_load", { p_flight: id, p_cargo: ids.cargo, p_tickets: ids.tickets, p_bookings: ids.bookings });
      KINDS.forEach(k => {
        const on = new Set(ids[k.key]);
        setters[k.key](list => list.map(x => on.has(x.id) ? { ...x, flightId: id } : x.flightId === id ? { ...x, flightId: null } : x));
      });
      toast("Flight saved", "success");
      close();
    } catch (e) {
      toast("Couldn't save the load: " + e.message, "error");
    }
    setSaving(false);
  };

  const del = async () => {
    const id = confirmDelete;
    setConfirmDelete(null);
    try {
      await sb.remove("flights", id);
      setFlights(list => list.filter(x => x.id !== id));
      KINDS.forEach(k => setters[k.key](list => list.map(x => x.flightId === id ? { ...x, flightId: null } : x)));
      toast("Flight deleted", "success");
    } catch (e) { toast("Couldn't delete: " + e.message, "error"); }
  };

  const waiting = unflown(data);
  const sorted = [...flights].sort((a, b) => String(b.flightDate || "").localeCompare(String(a.flightDate || "")) || String(b.id).localeCompare(String(a.id)));
  const canEdit = can("edit");

  return (
    <div>
      {confirmDelete && <ConfirmModal title="Delete this flight?" message="Delete this flight? Its cargo and passengers go back to waiting to fly." onConfirm={del} onCancel={() => setConfirmDelete(null)} />}
      <PageHead title="Flights" meta="Plane hire, load and profit">
        {canEdit && <button type="button" className="btn btn-primary" onClick={openNew}><Icon name="plus" size={16} />Record flight</button>}
      </PageHead>
      <p className="fl-waiting">Waiting to fly: {waiting.cargo.length} cargo · {plural(waiting.tickets.length, "ticket", "tickets")} · {plural(waiting.bookings.length, "booking", "bookings")}</p>

      {sorted.length === 0 ? (
        <div className="panel"><div className="empty"><Icon name="plane" size={44} /><h3>No flights yet</h3><p>Record each plane you hire, pick its load, and see the profit.</p></div></div>
      ) : (
        <div className="panel"><div className="table-wrap register fl-wrap"><table>
          <thead><tr><th className="fl-date">Date</th><th>Plane / operator</th><th className="fl-load">Load</th><th className="r fl-inc">Income $</th><th className="r fl-cost">Costs $</th><th className="r">Profit $</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{sorted.map(f => {
            const l = flightLoad(f, data), p = flightProfit(f, l);
            return (
              <tr key={f.id}>
                <td className="fl-date">{niceDate(f.flightDate)}</td>
                <td><div className="who">{f.operator || "—"}</div><div className="who-sub">{f.route}</div><div className="who-sub fl-load-sub">{niceDate(f.flightDate)} · {loadText(p)}</div></td>
                <td className="fl-load">{loadText(p)}</td>
                <td className="r amt fl-inc">{p.incomeUsd == null ? "—" : usd(p.incomeUsd)}</td>
                <td className="r amt fl-cost">{usd(p.costsUsd)}</td>
                <td className="r amt"><ProfitPill profit={p} /></td>
                <td><div className="row-actions">
                  <button type="button" className="icon-btn" onClick={() => printFlightSheet(f, data, userName)} aria-label="Print flight sheet" title="Print sheet"><Icon name="print" size={16} /></button>
                  {canEdit && <button type="button" className="icon-btn" onClick={() => openEdit(f)} aria-label={`Edit ${f.operator || "flight"} ${f.flightDate || ""}`} title="Edit"><Icon name="edit" size={16} /></button>}
                  {canEdit && <button type="button" className="icon-btn danger" onClick={() => setConfirmDelete(f.id)} aria-label={`Delete ${f.operator || "flight"} ${f.flightDate || ""}`} title="Delete"><Icon name="trash" size={16} /></button>}
                </div></td>
              </tr>
            );
          })}</tbody>
        </table></div></div>
      )}

      {showForm && (
        <Drawer title={saved && draft.id ? "Edit flight" : "Record flight"} onClose={close}
          footer={<><span className="spacer" /><button type="button" className="btn btn-secondary" onClick={close}>Cancel</button><SaveButton saving={saving} label="Save flight" form="flight-form" /></>}>
          <form id="flight-form" onSubmit={submit} noValidate>
            <fieldset className="fieldset"><legend>Flight</legend><div className="fields">
              <Field id="fl-date" label="Date" required error={dateError}><input {...ctl("fl-date", dateError)} type="date" value={draft.flightDate || ""} onChange={e => set("flightDate", e.target.value)} /></Field>
              <Field id="fl-route" label="Route"><input {...ctl("fl-route")} value={draft.route || ""} onChange={e => set("route", e.target.value)} /></Field>
              <Field id="fl-op" label="Plane / operator" span><input {...ctl("fl-op")} autoComplete="off" value={draft.operator || ""} onChange={e => set("operator", e.target.value)} /></Field>
              <Field id="fl-hire" label="Plane hire ($)" error={costErrors.hireUsd}><input {...ctl("fl-hire", costErrors.hireUsd)} type="number" step="any" min="0" inputMode="decimal" value={draft.hireUsd} onChange={e => set("hireUsd", e.target.value)} /></Field>
              <Field id="fl-other" label="Other costs ($)" error={costErrors.otherCostsUsd}><input {...ctl("fl-other", costErrors.otherCostsUsd)} type="number" step="any" min="0" inputMode="decimal" value={draft.otherCostsUsd} onChange={e => set("otherCostsUsd", e.target.value)} /></Field>
              <Field id="fl-note" label="Other costs note" span><input {...ctl("fl-note")} value={draft.otherCostsNote || ""} onChange={e => set("otherCostsNote", e.target.value)} /></Field>
              <Field id="fl-rate" label="Rate (SSP per $1)" hint="Cargo SSP ÷ rate = $" span><input {...ctl("fl-rate")} type="number" step="any" min="0" inputMode="decimal" value={draft.rateSspPerUsd} onChange={e => set("rateSspPerUsd", e.target.value)} /></Field>
            </div></fieldset>
            <fieldset className="fieldset"><legend>Load</legend>
              {hidden > 0 && <p className="who-sub" role="alert">{hidden} ticked {hidden === 1 ? "item is" : "items are"} dated after this flight and won't be saved.</p>}
              {KINDS.map(k => <LoadGroup key={k.key} kind={k} items={cands[k.key]} selected={sel[k.key]} onToggle={id => toggle(k.key, id)} onToggleAll={on => toggleAll(k.key, on)} />)}
            </fieldset>
            <div className="fl-summary" aria-label="Flight summary" role="group">
              <div><span>Cargo</span><b>{ssp(live.cargoSsp.billed)}{live.cargoUsd != null && ` ≈ ${usd(live.cargoUsd)}`}</b></div>
              <div><span>Tickets and bookings</span><b>{usd(live.travelUsd.billed)}</b></div>
              <div><span>Costs</span><b>{usd(live.costsUsd)}</b></div>
              <div><span>Profit</span>{live.profitUsd == null ? <span className="pill partial">Rate needed</span> : <b className={live.profitUsd < 0 ? "owed" : ""}>{usd(live.profitUsd)}</b>}</div>
              <div className="who-sub">Collected: {ssp(live.cargoSsp.collected)} cargo, {usd(live.travelUsd.collected)} travel · Owed: {ssp(live.cargoSsp.owed)} cargo, {usd(live.travelUsd.owed)} travel</div>
            </div>
          </form>
        </Drawer>
      )}
    </div>
  );
}
