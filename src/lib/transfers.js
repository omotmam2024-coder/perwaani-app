// Money transfers: the rules that don't depend on the screen.
// Senders usually pay in SSP; receivers usually collect Birr (ETB).

export const OFFICES = ["Juba", "Pochalla", "Gambella", "Pinyudo", "Abobo", "Dimma"];
export const CURRENCIES = ["SSP", "ETB", "USD"];
export const CURRENCY_NAMES = { SSP: "SSP", ETB: "Birr", USD: "USD" };
export const TRANSFER_STATUSES = ["Waiting", "Paid out", "Cancelled", "Refunded"];
export const statusLabel = s => (s === "Waiting" ? "Waiting for pickup" : s || "—");
export const CLOSED = new Set(["Cancelled", "Refunded"]);

const num = v => (v === "" || v == null || isNaN(Number(v)) ? null : Number(v));

// Rate is "[sent currency] per 1 [payout currency]", e.g. 35 SSP per 1 Birr.
// Returns "" when the payout can't be worked out, so the form shows a blank.
export function calcPayout(amount, rate, sentCur, payoutCur) {
  const a = num(amount);
  if (a === null) return "";
  if (sentCur === payoutCur) return a;
  const r = num(rate);
  if (r === null || r <= 0) return "";
  return Math.round((a / r) * 100) / 100;
}

export function nextTransferRef(rows) {
  const max = rows.reduce((m, r) => {
    const hit = /^TRF-(\d+)$/.exec(r?.ref || "");
    return hit ? Math.max(m, parseInt(hit[1], 10)) : m;
  }, 0);
  return `TRF-${String(max + 1).padStart(4, "0")}`;
}

// Pickup codes come from the browser's secure random generator, so one code
// can't be used to guess the next.
const secureRandom = () => {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  return c?.getRandomValues ? c.getRandomValues(new Uint32Array(1))[0] / 4294967296 : Math.random();
};

export function makePickupCode(rand = secureRandom) {
  return String(Math.min(999999, Math.floor(rand() * 1000000))).padStart(6, "0");
}

export const totalDue = t => (Number(t.amountSent) || 0) + (Number(t.fee) || 0);
const paidOf = t => (t.amountPaid === "" || t.amountPaid == null ? totalDue(t) : Number(t.amountPaid) || 0);
export const owedOf = t => (CLOSED.has(t.status) ? 0 : Math.max(0, totalDue(t) - paidOf(t)));
export const paidByCustomer = paidOf;

// Columns the app reads. The pickup code is left out: the database only lets
// staff and above fetch it one transfer at a time (transfer_pickup_code), so
// viewers never see codes.
export const TRANSFER_COLUMNS = [
  "id", "ref", "transfer_date", "sender_name", "sender_phone", "sender_office",
  "receiver_name", "receiver_phone", "receiver_office", "amount_sent", "sent_currency",
  "fee", "rate", "payout_amount", "payout_currency", "amount_paid", "status",
  "paid_out_at", "paid_out_by", "collector_name", "collector_id", "remarks", "created_at",
  "received_by", "updated_at", "customer_id",
].join(",");

// Paid-out and refunded transfers are kept as the record of the money
export const isKeptRecord = t => t.status === "Paid out" || t.status === "Refunded";

export const transferFromDB = r => ({
  id: r.id, ref: r.ref, date: r.transfer_date,
  senderName: r.sender_name, senderPhone: r.sender_phone, senderOffice: r.sender_office,
  receiverName: r.receiver_name, receiverPhone: r.receiver_phone, receiverOffice: r.receiver_office,
  amountSent: r.amount_sent, sentCurrency: r.sent_currency, fee: r.fee, rate: r.rate,
  payoutAmount: r.payout_amount, payoutCurrency: r.payout_currency, amountPaid: r.amount_paid,
  pickupCode: r.pickup_code, status: r.status, paidOutAt: r.paid_out_at, paidOutBy: r.paid_out_by,
  collectorName: r.collector_name, collectorId: r.collector_id, remarks: r.remarks,
  receivedBy: r.received_by, updatedAt: r.updated_at, customerId: r.customer_id ?? null,
});

// received_by is never sent: the database fills it in from the signed-in user.
export const transferToDB = t => ({
  id: t.id, ref: t.ref, transfer_date: t.date || null,
  sender_name: t.senderName, sender_phone: t.senderPhone, sender_office: t.senderOffice,
  receiver_name: t.receiverName, receiver_phone: t.receiverPhone, receiver_office: t.receiverOffice,
  amount_sent: Number(t.amountSent) || 0, sent_currency: t.sentCurrency, fee: Number(t.fee) || 0,
  rate: t.sentCurrency === t.payoutCurrency ? 1 : Number(t.rate) || 0,
  payout_amount: Number(t.payoutAmount) || 0, payout_currency: t.payoutCurrency,
  amount_paid: paidOf(t), pickup_code: t.pickupCode, status: t.status,
  paid_out_at: t.paidOutAt ?? null, paid_out_by: t.paidOutBy ?? null,
  collector_name: t.collectorName ?? null, collector_id: t.collectorId ?? null, remarks: t.remarks,
});

// Figures for the dashboard and reports, always grouped by currency.
// Waiting money belongs to customers; only fees are Perwaani's revenue.
export function summarizeTransfers(rows) {
  const waiting = {}, fees = {}, owed = {};
  for (const t of rows) {
    if (t.status === "Waiting") {
      const w = (waiting[t.payoutCurrency] ||= { amount: 0, count: 0 });
      w.amount += Number(t.payoutAmount) || 0;
      w.count += 1;
    }
    if (CLOSED.has(t.status)) continue;
    fees[t.sentCurrency] = (fees[t.sentCurrency] || 0) + (Number(t.fee) || 0);
    const o = owedOf(t);
    if (o > 0) owed[t.sentCurrency] = (owed[t.sentCurrency] || 0) + o;
  }
  return { waiting, fees, owed };
}


/* ══════════════════════════════════════════════
   MONEY TRANSFERS
   Senders usually pay SSP at one office; receivers collect Birr at another.
   Paying out goes through the database (pay_out_transfer), which checks the
   pickup code, so it can't be done by editing the record.
══════════════════════════════════════════════ */
export const curName = c => CURRENCY_NAMES[c] || c;
