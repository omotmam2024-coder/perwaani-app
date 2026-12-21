import { Icon, PageHead } from "../components/ui";
import { OWED_EPS, calcPaid, fmt, money } from "../lib/format";
import { TRANSFER_STATUSES, statusLabel, summarizeTransfers } from "../lib/transfers";
import { perCurrency } from "./Transfers";


/* ══════════════════════════════════════════════
   REPORTS
   SSP (cargo) and USD (travel) are never added together.
══════════════════════════════════════════════ */
export function Reports({ cargo, tickets, bookings, transfers = [], transfersMissing }) {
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
