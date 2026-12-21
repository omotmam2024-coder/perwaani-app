
export const fmt   = n => Number(n||0).toLocaleString("en-US");

// partial-payment helpers (blank amountPaid = paid in full)
export const calcPaid=(amount,amountPaid)=>(amountPaid===""||amountPaid==null)?Number(amount||0):Number(amountPaid||0);

export const calcBal=(amount,amountPaid)=>Number(amount||0)-calcPaid(amount,amountPaid);

export const today = () => new Date().toISOString().slice(0,10);

// FIX BUG-04: uid() is now the canonical ID generator for all records
export const uid   = p  => `${p}-${Date.now()}-${Math.floor(Math.random()*1000)}`;


export const money = (cur, n) => `${cur} ${fmt(n)}`;

export const OWED_EPS = 0.0001;

export const payStateOf = (amount, amountPaid) => {
  const bal = calcBal(amount, amountPaid);
  if (bal <= OWED_EPS) return "Paid";
  return calcPaid(amount, amountPaid) <= OWED_EPS ? "Unpaid" : "Partial";
};
