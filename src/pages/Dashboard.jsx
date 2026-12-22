import { useMemo, useState } from "react";
import { MonthBars, Sparkline } from "../components/charts";
import { Icon, Route, TagId } from "../components/ui";
import { PERIODS, defaultPeriod, monthlySeries, pctChange, periodRange, periodTotals, toEntries, topDebtors } from "../lib/dashboard";
import { OWED_EPS, calcBal, calcPaid, fmt, money } from "../lib/format";
import { owedOf, summarizeTransfers } from "../lib/transfers";
import { TransferStatus } from "./Transfers";


/* ══════════════════════════════════════════════
   DASHBOARD
══════════════════════════════════════════════ */
const curRank = c => (c === "SSP" ? 0 : c === "$" ? 1 : 2);
const byCurrency = obj => Object.entries(obj).sort((a, b) => curRank(a[0]) - curRank(b[0]) || a[0].localeCompare(b[0]));
const KIND_ICON = { Cargo: "cargo", Ticket: "ticket", Booking: "booking", Transfer: "transfer" };

function greeting(now, userName) {
  const h = now.getHours();
  const part = h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
  const first = String(userName || "").trim().split(/\s+/)[0];
  return first ? `Good ${part}, ${first}` : `Good ${part}`;
}

function ChangeChip({ now, prev, show }) {
  if (!show) return null;
  const pct = pctChange(now, prev);
  if (pct === null) return now > 0 ? <span className="chg neutral">New</span> : null;
  const up = pct >= 0;
  return <span className={`chg ${up ? "up" : "down"}`}>{up ? "▲" : "▼"} {Math.abs(pct).toFixed(0)}%</span>;
}

function Kpi({ icon, label, children, chip, note, spark }) {
  return (
    <div className="panel kpi">
      <div className="kpi-label"><span className="kpi-icon"><Icon name={icon} size={14}/></span>{label}</div>
      <div className="kpi-body">
        <div className="kpi-main">{children}{chip}</div>
        {note && <div className="kpi-note">{note}</div>}
        {spark}
      </div>
    </div>
  );
}

const Figure = ({ cur, value }) => {
  const text = fmt(value);
  return <div className={`kpi-fig${text.length > 12 ? " long" : ""}`}><span className="cur">{cur}</span>{text}</div>;
};

const pillFor = (owes, paid) => (!owes ? { cls: "paid", text: "Paid" } : paid ? { cls: "partial", text: "Part paid" } : { cls: "owed", text: "Owes" });

export function Dashboard({ cargo, tickets, bookings, transfers = [], transfersMissing, onNavigate, userName }) {
  const now = useMemo(() => new Date(), []);
  const entries = useMemo(() => toEntries({ cargo, tickets, bookings, transfers }), [cargo, tickets, bookings, transfers]);
  const [period, setPeriod] = useState(() => defaultPeriod(entries, now));
  const [tab, setTab] = useState("cargo");

  const range = periodRange(period, now);
  const totals = periodTotals(entries, range);
  const prev = range ? periodTotals(entries, { start: range.prevStart, end: range.prevEnd }) : null;
  const showChange = !!range;
  const cargoSpark = monthlySeries(entries, "cargo", now).map(m => m.value);
  const travelSpark = monthlySeries(entries, "travel", now).map(m => m.value);

  const owed = byCurrency(totals.owed);
  const waiting = transfersMissing ? [] : byCurrency(summarizeTransfers(transfers).waiting);

  const transferCurs = useMemo(
    () => byCurrency(Object.fromEntries(entries.filter(e => e.group === "transfer").map(e => [e.cur, 1]))).map(([c]) => c),
    [entries],
  );
  const tabs = [
    { id: "cargo", label: "Cargo · SSP", group: "cargo", cur: "SSP", cap: "Cargo billed per month in SSP" },
    { id: "travel", label: "Travel · $", group: "travel", cur: "$", cap: "Travel billed per month in $" },
    ...transferCurs.map(c => ({ id: `fees-${c}`, label: `Transfer fees · ${c}`, group: "transfer", cur: c, cap: `Transfer fees per month in ${c}` })),
  ];
  const active = tabs.find(t => t.id === tab) || tabs[0];
  const series = monthlySeries(entries, active.group, now, 6, active.cur);
  const chartLabel = `${active.cap}: ${series.map(s => `${s.label} ${money(active.cur, s.value)}`).join(", ")}`;

  const debtors = topDebtors(entries, 3, now);

  const payBreak = {}, itemBreak = {};
  cargo.forEach(r => { const p = r.paymentMethod || "Other"; payBreak[p] = (payBreak[p] || 0) + Number(r.amount || 0); });
  cargo.forEach(r => { const d = r.description || "Other"; itemBreak[d] = (itemBreak[d] || 0) + 1; });
  const byValue = o => Object.entries(o).sort((a, b) => b[1] - a[1]);

  const state = (amount, paid) => pillFor(calcBal(amount, paid) > OWED_EPS, calcPaid(amount, paid) > OWED_EPS);
  const recent = [
    ...cargo.map(r => ({ kind:"Cargo", key:r.id, ref:<span className="item-chip">{r.description||"Cargo"}</span>, name:r.senderName||"—", sub:r.receiverName?`to ${r.receiverName}`:"", amount:money("SSP", r.amount), pill:state(r.amount, r.amountPaid), date:r.receivingDate })),
    ...tickets.map(r => ({ kind:"Ticket", key:r.id, ref:<TagId>#{r.ticketNo}</TagId>, name:r.passengerName||"—", sub:<Route from={r.from} to={r.to}/>, amount:money("$", r.fees), pill:state(r.fees, r.amountPaid), date:r.date })),
    ...bookings.map(r => ({ kind:"Booking", key:r.id, ref:<TagId>{r.bookingId||"—"}</TagId>, name:r.passengerName||"—", sub:<Route from={r.from} to={r.to}/>, amount:money("$", r.total), pill:state(r.total, r.amountPaid), date:r.bookingDate })),
    ...transfers.map(r => ({ kind:"Transfer", key:r.id, ref:<TagId>{r.ref}</TagId>, name:r.senderName||"—", sub:<Route from={r.senderOffice} to={r.receiverOffice} icon="transfer"/>, amount:money(r.payoutCurrency, r.payoutAmount), pill:pillFor(owedOf(r) > OWED_EPS, false), status:r.status, date:r.date })),
  ].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)).slice(0, 8);

  const dateText = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="dash">
      <div className="dash-head">
        <div>
          <h2 className="dash-greet">{greeting(now, userName)}</h2>
          <div className="dash-date">{dateText}</div>
        </div>
        <div className="dash-tools">
          <div className="segmented" role="group" aria-label="Period">
            {PERIODS.map(p => <button key={p.id} type="button" aria-pressed={period === p.id} onClick={() => setPeriod(p.id)}>{p.label}</button>)}
          </div>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate("cargo")}><Icon name="plus" size={16}/>Receive cargo</button>
        </div>
      </div>

      <div className="kpi-grid">
        <Kpi icon="cargo" label="Cargo billed"
          chip={<ChangeChip now={totals.cargo.revenue} prev={prev?.cargo.revenue} show={showChange}/>}
          note={`${totals.cargo.count} ${totals.cargo.count === 1 ? "shipment" : "shipments"}`}
          spark={cargoSpark.some(v => v) && <span className="kpi-spark"><Sparkline values={cargoSpark} label="Cargo billed, last 6 months"/></span>}>
          <Figure cur="SSP" value={totals.cargo.revenue}/>
        </Kpi>
        <Kpi icon="ticket" label="Travel billed"
          chip={<ChangeChip now={totals.travel.revenue} prev={prev?.travel.revenue} show={showChange}/>}
          note={`${totals.travel.count} ${totals.travel.count === 1 ? "ticket or booking" : "tickets and bookings"}`}
          spark={travelSpark.some(v => v) && <span className="kpi-spark"><Sparkline values={travelSpark} label="Travel billed, last 6 months"/></span>}>
          <Figure cur="$" value={totals.travel.revenue}/>
        </Kpi>
        <Kpi icon="invoice" label="Owed to Perwaani" note="All time · all registers">
          {owed.length === 0 ? <div className="kpi-fig settled">All settled</div>
            : owed.map(([c, v]) => <div key={c} className="kpi-line owed"><span className="cur">{c}</span>{fmt(v)}</div>)}
        </Kpi>
        <Kpi icon="transfer" label="Transfers waiting" note="Waiting for pickup">
          {transfersMissing ? <div className="kpi-fig none">Not set up</div>
            : waiting.length === 0 ? <div className="kpi-fig none">None waiting</div>
            : waiting.map(([c, w]) => <div key={c} className="kpi-line"><span className="cur">{c}</span>{fmt(w.amount)}<span className="kpi-count">{w.count} {w.count === 1 ? "transfer" : "transfers"}</span></div>)}
        </Kpi>
      </div>

      <div className="dash-row">
        <section className="panel panel-body chart-panel">
          <div className="sec-head"><h2 className="sec-title">Revenue by month</h2><span className="panel-note">Last 6 months</span></div>
          <div className="segmented sm" role="group" aria-label="Revenue chart">
            {tabs.map(t => <button key={t.id} type="button" aria-pressed={active.id === t.id} onClick={() => setTab(t.id)}>{t.label}</button>)}
          </div>
          {series.some(m => m.value > 0) ? (
            <div className="chart-scroll"><div className="chart-inner">
              <MonthBars data={series} format={v => money(active.cur, v)} label={chartLabel}/>
            </div></div>
          ) : (
            <div className="chart-empty"><Icon name="report" size={28}/><span>No revenue in these months</span></div>
          )}
        </section>

        <section className="panel panel-body">
          <div className="sec-head"><h2 className="sec-title">Who owes most</h2><span className="panel-note">All registers</span></div>
          {debtors.length === 0 ? <p className="muted">Nobody owes anything.</p> : debtors.map(g => (
            <div key={g.cur} className="debtor-group">
              <div className="debtor-cur">{g.cur}</div>
              {g.rows.map(r => (
                <button key={`${r.kind}-${r.id}`} type="button" className="debtor" onClick={() => onNavigate(r.page)}>
                  <span className="debtor-who">
                    <span className="debtor-name">{r.name || "—"}</span>
                    <span className="debtor-sub">{r.kind}{r.days !== null && ` · ${r.days} ${r.days === 1 ? "day" : "days"}`}</span>
                  </span>
                  <span className="debtor-amt">{money(g.cur, r.owed)}</span>
                </button>
              ))}
            </div>
          ))}
        </section>
      </div>

      <div className="dash-row">
        <section className="panel panel-body">
          <div className="sec-head"><h2 className="sec-title">Latest activity</h2><span className="panel-note">Newest first</span></div>
          {recent.length === 0 ? (
            <div className="empty">
              <Icon name="cargo" size={44}/>
              <h3>Nothing recorded yet</h3>
              <p>Receive a shipment or issue a ticket and it will show up here.</p>
              <button type="button" className="btn btn-primary" onClick={() => onNavigate("cargo")}><Icon name="plus" size={16}/>Receive cargo</button>
            </div>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th className="col-type">Type</th><th className="col-ref">Reference</th><th>Customer</th><th className="col-date">Date</th><th className="r">Amount</th></tr></thead>
              <tbody>{recent.map(r => (
                <tr key={`${r.kind}-${r.key}`}>
                  <td className="col-type"><span className="type-cell"><span className="type-icon" title={r.kind}><Icon name={KIND_ICON[r.kind]} size={15}/></span><span className="muted">{r.kind}</span></span></td>
                  <td className="col-ref">{r.ref}</td>
                  <td><span className="ref-cell"><span className="type-icon type-inline" role="img" aria-label={r.kind} title={r.kind}><Icon name={KIND_ICON[r.kind]} size={15}/></span><span className="who-wrap"><div className="who">{r.name}</div><div className="who-sub">{r.sub}</div></span></span></td>
                  <td className="date col-date">{r.date || "—"}</td>
                  <td className="r amt">{r.amount}<div style={{ marginTop: 4 }}>{r.kind === "Transfer" ? <><TransferStatus status={r.status}/>{r.pill.cls !== "paid" && <span className={`pill ${r.pill.cls}`} style={{ marginLeft: 4 }}>{r.pill.text}</span>}</> : <span className={`pill ${r.pill.cls}`}>{r.pill.text}</span>}</div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>

        <section className="panel panel-body">
          <div className="sec-head"><h2 className="sec-title">Cargo mix</h2><span className="panel-note">All time</span></div>
          <div className="mix-title">Most shipped items</div>
          {byValue(itemBreak).length ? <MixBars entries={byValue(itemBreak).slice(0, 6)} format={v => `${v} ${v === 1 ? "shipment" : "shipments"}`}/> : <p className="muted">No cargo yet.</p>}
          <div className="mix-title second">Billed by payment method</div>
          {byValue(payBreak).length ? <MixBars entries={byValue(payBreak)} format={v => money("SSP", v)}/> : <p className="muted">No cargo yet.</p>}
        </section>
      </div>
    </div>
  );
}

function MixBars({ entries, format }) {
  const max = Math.max(1, ...entries.map(([, v]) => v));
  return (
    <div className="mix">
      {entries.map(([k, v]) => (
        <div className="mix-row" key={k}>
          <span>{k}</span><span className="mix-val">{format(v)}</span>
          <div className="meter neutral"><span style={{ width: `${(v / max) * 100}%` }}/></div>
        </div>
      ))}
    </div>
  );
}
