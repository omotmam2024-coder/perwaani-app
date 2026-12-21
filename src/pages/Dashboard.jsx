import { Icon, Route, TagId } from "../components/ui";
import { OWED_EPS, calcBal, calcPaid, fmt, money } from "../lib/format";
import { owedOf, summarizeTransfers } from "../lib/transfers";


/* ══════════════════════════════════════════════
   DASHBOARD
══════════════════════════════════════════════ */
export function LedgerSide({ name, count, cur, billed, collected }) {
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
export function CurrencyList({ entries, empty, render }) {
  const list = Object.entries(entries);
  if (!list.length) return <p className="muted">{empty}</p>;
  return <ul className="cur-list">{list.map(([c, v]) => <li key={c}>{render(c, v)}</li>)}</ul>;
}


export function TransfersSummary({ transfers, missing, onNavigate }) {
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


export function Bars({ entries, format }) {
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


export function Dashboard({ cargo, tickets, bookings, transfers = [], transfersMissing, onNavigate }) {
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
