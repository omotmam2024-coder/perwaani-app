// Flight profit: pure functions, no screen code.
// Cargo is SSP; tickets and bookings are $. SSP is turned into $ only with a
// usable rate (SSP per $1); without one every $ income/profit figure is null.
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const validDate = d => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null);

export function validRate(r) {
  if (r === "" || r == null || typeof r === "boolean") return null;
  const n = Number(r);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export const flightFromDB = r => ({
  id: r.id, flightDate: r.flight_date, route: r.route, operator: r.operator,
  hireUsd: num(r.hire_usd), otherCostsUsd: num(r.other_costs_usd), otherCostsNote: r.other_costs_note,
  rateSspPerUsd: r.rate_ssp_per_usd == null ? null : Number(r.rate_ssp_per_usd), createdBy: r.created_by, updatedAt: r.updated_at,
});

export const flightToDB = f => ({
  id: f.id, flight_date: f.flightDate || null, route: f.route, operator: f.operator,
  hire_usd: num(f.hireUsd), other_costs_usd: num(f.otherCostsUsd), other_costs_note: f.otherCostsNote,
  rate_ssp_per_usd: validRate(f.rateSspPerUsd),
});

const DATE_KEY = { cargo: "receivingDate", tickets: "date", bookings: "bookingDate" };
const KINDS = ["cargo", "tickets", "bookings"];

export function flightLoad(flight, data = {}) {
  const out = {};
  for (const k of KINDS) out[k] = (data[k] || []).filter(x => x.flightId != null && x.flightId === flight.id);
  return out;
}

export function unflown(data = {}) {
  const out = {};
  for (const k of KINDS) out[k] = (data[k] || []).filter(x => x.flightId == null);
  return out;
}

// newest first by date then id; blank dates last
const newestFirst = key => (a, b) => {
  const da = validDate(a[key]) || "", db = validDate(b[key]) || "";
  if (da !== db) { if (!da) return 1; if (!db) return -1; return da < db ? 1 : -1; }
  return String(b.id) < String(a.id) ? -1 : String(b.id) > String(a.id) ? 1 : 0;
};

export function loadCandidates(flight, data = {}) {
  const fd = validDate(flight.flightDate);
  const own = x => flight.id != null && x.flightId === flight.id;
  const out = {};
  for (const k of KINDS) {
    const items = data[k] || [];
    // items already on this flight always stay listed, whatever their date
    const mine = items.filter(own).sort(newestFirst(DATE_KEY[k]));
    const rest = items.filter(x => {
      if (own(x) || x.flightId != null) return false;
      const d = validDate(x[DATE_KEY[k]]);
      return !d || !fd || d <= fd;
    }).sort(newestFirst(DATE_KEY[k]));
    out[k] = [...mine, ...rest];
  }
  return out;
}

function sumItems(items, amountKey) {
  let billed = 0, collected = 0, owed = 0;
  for (const it of items || []) {
    const b = num(it[amountKey]);
    const p = (it.amountPaid === "" || it.amountPaid == null) ? b : num(it.amountPaid);
    billed += b; collected += p; owed += Math.max(0, b - p);
  }
  return { billed, collected, owed };
}

export function flightProfit(flight, load = {}) {
  const cargoSsp = sumItems(load.cargo, "amount");
  const t = sumItems(load.tickets, "fees"), b = sumItems(load.bookings, "total");
  const travelUsd = { billed: t.billed + b.billed, collected: t.collected + b.collected, owed: t.owed + b.owed };
  const rate = validRate(flight.rateSspPerUsd);
  const cargoUsd = rate ? cargoSsp.billed / rate : null;
  const incomeUsd = cargoUsd == null ? null : cargoUsd + travelUsd.billed;
  const costsUsd = num(flight.hireUsd) + num(flight.otherCostsUsd);
  return {
    counts: { cargo: (load.cargo || []).length, tickets: (load.tickets || []).length, bookings: (load.bookings || []).length },
    cargoSsp, travelUsd, rate, cargoUsd, incomeUsd, costsUsd,
    profitUsd: incomeUsd == null ? null : incomeUsd - costsUsd,
  };
}
