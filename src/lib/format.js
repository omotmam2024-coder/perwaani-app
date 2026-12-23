
export const fmt   = n => Number(n||0).toLocaleString("en-US");

// partial-payment helpers (blank amountPaid = paid in full)
export const calcPaid=(amount,amountPaid)=>(amountPaid===""||amountPaid==null)?Number(amount||0):Number(amountPaid||0);

export const calcBal=(amount,amountPaid)=>Number(amount||0)-calcPaid(amount,amountPaid);

// Today on this computer's calendar (UTC would still say yesterday until 2 am in Juba)
export const today = () => {
  const d = new Date(), two = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

// FIX BUG-04: uid() is now the canonical ID generator for all records
export const uid   = p  => `${p}-${Date.now()}-${Math.floor(Math.random()*1000)}`;


export const money = (cur, n) => `${cur} ${fmt(n)}`;

// $ amounts without a space: whole dollars show no decimals, otherwise two; the sign sits before the $
export const usd = n => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`;
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2026-12-23" -> "23 Dec 2026"; anything else -> "—"
export const niceDate = d => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || "");
  if (!m) return "—";
  const mo = Number(m[2]), day = Number(m[3]);
  return mo >= 1 && mo <= 12 && day >= 1 && day <= new Date(Number(m[1]), mo, 0).getDate() ? `${day} ${MON[mo - 1]} ${m[1]}` : d;
};

export const OWED_EPS = 0.0001;

export const payStateOf = (amount, amountPaid) => {
  const bal = calcBal(amount, amountPaid);
  if (bal <= OWED_EPS) return "Paid";
  return calcPaid(amount, amountPaid) <= OWED_EPS ? "Unpaid" : "Partial";
};
