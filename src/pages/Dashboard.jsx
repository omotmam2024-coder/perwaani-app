import { useMemo, useState } from "react";
import { LineChart, Ring, Sparkline, compact } from "../components/charts";
import { Icon, Route, TagId } from "../components/ui";
import { monthlySeries, periodRange, periodTotals, toEntries } from "../lib/dashboard";
import { unflown } from "../lib/flights";
import { RANGES, attentionItems, flightRows, overviewRange, profitSeries, profitSummary } from "../lib/overview";
import { OWED_EPS, calcBal, calcPaid, fmt, money, niceDate, usd } from "../lib/format";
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

function Card({ label, children, note, spark }) {
  return (
    <div className="ov-card">
      <div className="ov-label">{label}</div>
      <div className="ov-card-main">{children}</div>
      <div className="ov-card-foot">{note && <div className="ov-note">{note}</div>}{spark || null}</div>
    </div>
  );
}

const Figure = ({ cur, value }) => <div className="ov-card-fig"><span className="cur">{cur}</span>{fmt(value)}</div>;

const usdTick = v => `${v < 0 ? "-" : ""}$${compact(Math.abs(v))}`;

const pillFor = (owes, paid) => (!owes ? { cls: "paid", text: "Paid" } : paid ? { cls: "partial", text: "Part paid" } : { cls: "owed", text: "Owes" });

export function Dashboard({ cargo, tickets, bookings, transfers = [], flights = [], transfersMissing, onNavigate, userName }) {
  const now = useMemo(() => new Date(), []);
  const entries = useMemo(() => toEntries({ cargo, tickets, bookings, transfers }), [cargo, tickets, bookings, transfers]);
  const [rangeId, setRangeId] = useState("1m");

  const data = useMemo(() => ({ cargo, tickets, bookings }), [cargo, tickets, bookings]);
  const rows = useMemo(() => flightRows(flights, data), [flights, data]);
  const range = overviewRange(rangeId, now);
  const sum = profitSummary(rows, range);
  const prevSum = profitSummary(rows, { start: range.prevStart, end: range.prevEnd });
  const series = profitSeries(rows, rangeId, now);

  const month = periodRange("month", now);
  const monthTotals = periodTotals(entries, month);
  const owed = byCurrency(periodTotals(entries, null).owed);
  const cargoSpark = monthlySeries(entries, "cargo", now).map(m => m.value);
  const travelSpark = monthlySeries(entries, "travel", now).map(m => m.value);
  const transfersSummary = useMemo(() => summarizeTransfers(transfers), [transfers]);
  const waiting = transfersMissing ? [] : byCurrency(transfersSummary.waiting);
  const toFly = unflown(data).cargo.length;
  const attention = attentionItems({ rows, data, entries, transfersSummary, transfersMissing }, now);

  const noFlights = flights.length === 0;
  const headline = noFlights ? "No flights yet" : sum.count === 0 ? "No flights in this period" : sum.profitUsd == null ? "Rate needed" : usd(sum.profitUsd);
  const headClass = !noFlights && sum.count > 0 && sum.profitUsd != null ? (sum.profitUsd < 0 ? " neg" : "") : " plain";
  const diffRaw = sum.rated > 0 && prevSum.rated > 0 && sum.profitUsd != null && prevSum.profitUsd != null ? Math.round((sum.profitUsd - prevSum.profitUsd) * 100) / 100 : null;
  const diff = diffRaw === 0 ? null : diffRaw;
  // Income and profit only count flights with a rate; costs count every flight. This is the gap between them.
  const unratedCosts = sum.rated > 0 ? Math.round((sum.costsUsd - (sum.incomeUsd - sum.profitUsd)) * 100) / 100 : 0;
  const chartLabel = `Profit after plane hire, ${RANGES.find(r => r.id === rangeId).label}: ${series.map(p => `${p.label} ${usd(p.value)}`).join(", ")}`;

  const splitParts = [
    { label: "Cargo", value: sum.split.cargo, tone: "navy" },
    { label: "Tickets", value: sum.split.tickets, tone: "cyan" },
    { label: "Bookings", value: sum.split.bookings, tone: "gold" },
  ];
  const splitTotal = splitParts.reduce((t, p) => t + p.value, 0);

  const state = (amount, paid) => pillFor(calcBal(amount, paid) > OWED_EPS, calcPaid(amount, paid) > OWED_EPS);
  const recent = [
    ...cargo.map(r => ({ kind:"Cargo", key:r.id, ref:<span className="item-chip">{r.description||"Cargo"}</span>, name:r.senderName||"—", sub:r.receiverName?`to ${r.receiverName}`:"", amount:money("SSP", r.amount), pill:state(r.amount, r.amountPaid), date:r.receivingDate })),
    ...tickets.map(r => ({ kind:"Ticket", key:r.id, ref:<TagId>#{r.ticketNo}</TagId>, name:r.passengerName||"—", sub:<Route from={r.from} to={r.to}/>, amount:usd(r.fees), pill:state(r.fees, r.amountPaid), date:r.date })),
    ...bookings.map(r => ({ kind:"Booking", key:r.id, ref:<TagId>{r.bookingId||"—"}</TagId>, name:r.passengerName||"—", sub:<Route from={r.from} to={r.to}/>, amount:usd(r.total), pill:state(r.total, r.amountPaid), date:r.bookingDate })),
    ...transfers.map(r => ({ kind:"Transfer", key:r.id, ref:<TagId>{r.ref}</TagId>, name:r.senderName||"—", sub:<Route from={r.senderOffice} to={r.receiverOffice} icon="transfer"/>, amount:r.payoutCurrency === "$" ? usd(r.payoutAmount) : money(r.payoutCurrency, r.payoutAmount), pill:pillFor(owedOf(r) > OWED_EPS, false), status:r.status, date:r.date })),
  ].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)).slice(0, 8);

  const dateText = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  return (
    <div className="dash">
      <div className="dash-head">
        <div>
          <h1 className="dash-greet">{greeting(now, userName)}</h1>
          <div className="dash-date">{dateText}</div>
        </div>
        <div className="dash-tools">
          <button type="button" className="btn btn-secondary" onClick={() => onNavigate("flights")}><Icon name="plane" size={16}/>Record flight</button>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate("cargo")}><Icon name="cargo" size={16}/>New cargo</button>
        </div>
      </div>

      <div className="panel ov-strip">
        <Card label="Cargo billed this month" note={`${monthTotals.cargo.count} ${monthTotals.cargo.count === 1 ? "shipment" : "shipments"}`}
          spark={cargoSpark.some(v => v) && <span className="ov-spark"><Sparkline values={cargoSpark} label="Cargo billed, last 6 months"/></span>}>
          <Figure cur="SSP" value={monthTotals.cargo.revenue}/>
        </Card>
        <Card label="Travel billed this month" note={`${monthTotals.travel.count} ${monthTotals.travel.count === 1 ? "ticket or booking" : "tickets and bookings"}`}
          spark={travelSpark.some(v => v) && <span className="ov-spark"><Sparkline values={travelSpark} label="Travel billed, last 6 months"/></span>}>
          <Figure cur="$" value={monthTotals.travel.revenue}/>
        </Card>
        <Card label="Owed to you" note="All time, all registers">
          {owed.length === 0 ? <div className="ov-card-fig settled">All settled</div>
            : owed.map(([c, v]) => <div key={c} className="ov-line owed"><span className="cur">{c}</span>{fmt(v)}</div>)}
        </Card>
        <Card label="Transfers waiting" note="Waiting for pickup">
          {transfersMissing ? <div className="ov-card-fig none">Not set up</div>
            : waiting.length === 0 ? <div className="ov-card-fig none">None waiting</div>
            : waiting.map(([c, w]) => <div key={c} className="ov-line"><span className="cur">{c}</span>{fmt(w.amount)}<span className="ov-count">{w.count} {w.count === 1 ? "transfer" : "transfers"}</span></div>)}
        </Card>
        <Card label="Cargo waiting to fly" note="Not on any flight yet">
          <div className="ov-card-fig">{toFly}<span className="cur after">{toFly === 1 ? "item" : "items"}</span></div>
        </Card>
      </div>

      <div className="ov-main">
        <section className="panel ov-hero">
          <div className="ov-hero-top">
            <div>
              <h2 className="ov-hero-title">Profit after plane hire</h2>
              <div className="ov-hero-fig">
                <span className={`ov-fig${headClass}`}>{headline}</span>
                {diff !== null && <span className={`chg ${diff >= 0 ? "up" : "down"}`}>{diff >= 0 ? "▲" : "▼"} {usd(Math.abs(diff))} vs last period</span>}
              </div>
            </div>
            <div className="segmented" role="group" aria-label="Range">
              {RANGES.map(r => <button key={r.id} type="button" aria-pressed={rangeId === r.id} onClick={() => setRangeId(r.id)}>{r.label}</button>)}
            </div>
          </div>
          <dl className="ov-sub">
            <div><dt>Income $</dt><dd>{sum.incomeUsd == null ? "—" : usd(sum.incomeUsd)}</dd></div>
            <div><dt>Costs $</dt><dd>{usd(sum.costsUsd)}</dd></div>
            <div><dt>Flights</dt><dd>{sum.count}</dd></div>
            <div><dt>Rate needed</dt><dd>{sum.unrated}</dd></div>
          </dl>
          {sum.unrated > 0 && <p className="ov-sub-note">Costs include {sum.unrated} {sum.unrated === 1 ? "flight" : "flights"} without a rate.{unratedCosts > 0 && <span> Profit leaves out {sum.unrated === 1 ? "its" : "their"} {usd(unratedCosts)} until you add {sum.unrated === 1 ? "the rate" : "the rates"}.</span>}</p>}
          {sum.rated > 0 ? (
            <div className="ov-chart"><h3 className="ov-chart-title">{rangeId === "1m" ? "Running total this month" : "Profit each month"}</h3><LineChart points={series} format={usd} tick={usdTick} label={chartLabel}/></div>
          ) : (
            <div className="chart-empty"><Icon name="report" size={28}/><span>No priced flights in this period.</span></div>
          )}
        </section>

        <section className="panel ov-ring">
          <h2 className="ov-hero-title">Where flight income comes from</h2>
          {splitTotal > 0 ? (
            <div className="ov-ring-body">
              <div className="ov-ring-chart"><Ring parts={splitParts} center={splitTotal >= 100000 ? `$${compact(splitTotal)}` : usd(splitTotal)} label="Flight income split by cargo, tickets and bookings"/></div>
              <ul className="ov-legend">
                {splitParts.map(p => (
                  <li key={p.label}>
                    <span className={`ov-dot ${p.tone}`}/><span className="ov-legend-name">{p.label}</span>
                    <span className="ov-legend-val">{usd(p.value)}</span><span className="ov-legend-pct">{Math.round((p.value / splitTotal) * 100)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="chart-empty"><Icon name="report" size={28}/><span>No priced flights in this period.</span></div>
          )}
        </section>
      </div>

      <div className="ov-bottom">
        <section className="panel panel-body ov-latest">
          <div className="sec-head"><h2 className="sec-title">Latest activity</h2><span className="panel-note">Newest first</span></div>
          {recent.length === 0 ? (
            <div className="empty">
              <Icon name="cargo" size={44}/>
              <h3>Nothing recorded yet</h3>
              <p>Receive a shipment or issue a ticket and it will show up here.</p>
              <button type="button" className="btn btn-primary" onClick={() => onNavigate("cargo")}><Icon name="plus" size={16}/>New cargo</button>
            </div>
          ) : (
            <div className="table-wrap"><table>
              <thead><tr><th className="col-type">Type</th><th className="col-ref">Reference</th><th>Customer</th><th className="col-date">Date</th><th className="r">Amount</th></tr></thead>
              <tbody>{recent.map(r => (
                <tr key={`${r.kind}-${r.key}`}>
                  <td className="col-type"><span className="type-cell"><span className="type-icon" title={r.kind}><Icon name={KIND_ICON[r.kind]} size={15}/></span><span className="muted">{r.kind}</span></span></td>
                  <td className="col-ref">{r.ref}</td>
                  <td><span className="ref-cell"><span className="type-icon type-inline" role="img" aria-label={r.kind} title={r.kind}><Icon name={KIND_ICON[r.kind]} size={15}/></span><span className="who-wrap"><div className="who">{r.name}</div><div className="who-sub">{r.sub}</div></span></span></td>
                  <td className="date col-date">{niceDate(r.date)}</td>
                  <td className="r amt">{r.amount}<div style={{ marginTop: 4 }}>{r.kind === "Transfer" ? <><TransferStatus status={r.status}/>{r.pill.cls !== "paid" && <span className={`pill ${r.pill.cls}`} style={{ marginLeft: 4 }}>{r.pill.text}</span>}</> : <span className={`pill ${r.pill.cls}`}>{r.pill.text}</span>}</div></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </section>

        <section className="panel panel-body ov-attention">
          <div className="sec-head"><h2 className="sec-title">Needs attention</h2></div>
          <div className="ov-att-list">
            {attention.map(it => (
              <div key={it.id} className="ov-att">
                <div className="ov-att-text"><div className="ov-att-title">{it.title}</div><div className="ov-att-detail">{it.detail}</div></div>
                {it.page && <button type="button" className="btn btn-secondary btn-sm" aria-label={`Open: ${it.title}`} onClick={() => onNavigate(it.page)}>Open</button>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
