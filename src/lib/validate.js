import { OWED_EPS, today } from "./format";


// ══════════════════════════════════════════════════════════════
// SHARED VALIDATION HELPERS
// ══════════════════════════════════════════════════════════════
export const V = {
  required:   v => (!v || !String(v).trim()) ? "Required" : null,
  minLen:   (v,n) => (!v || String(v).trim().length < n) ? `Min ${n} characters` : null,
  positiveNum: v => {
    const n = parseFloat(v);
    if (v === "" || v === null || v === undefined) return "Required";
    if (isNaN(n)) return "Must be a number";
    if (n <= 0) return "Must be greater than 0";
    return null;
  },
  nonNegNum: v => {
    const n = parseFloat(v);
    if (v === "" || v === null || v === undefined) return null; // optional field
    if (isNaN(n)) return "Must be a number";
    if (n < 0) return "Cannot be negative";
    return null;
  },
  phone: v => {
    if (!v || !String(v).trim()) return null; // phone is optional
    const cleaned = String(v).replace(/[\s\-().+]/g, "");
    if (!/^\d{7,15}$/.test(cleaned)) return "Enter a valid phone number (7–15 digits)";
    return null;
  },
  email: v => {
    if (!v || !String(v).trim()) return "Required";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v).trim())) return "Enter a valid email address";
    return null;
  },
  date: v => (!v ? "Required" : null),
  notSameRoute: (from, to) => {
    if (!from || !to) return null;
    if (from.trim().toLowerCase() === to.trim().toLowerCase()) return "Origin and destination cannot be the same";
    return null;
  },
  dateNotPast: v => {
    if (!v) return null;
    if (new Date(v) < new Date(today())) return "Date cannot be in the past";
    return null;
  },
  dateOrder: (d1, d2, label) => {
    if (!d1 || !d2) return null;
    if (new Date(d2) < new Date(d1)) return `Must be after ${label}`;
    return null;
  },
  pct: v => {
    const n = parseFloat(v);
    if (v === "" || v === null || v === undefined) return null;
    if (isNaN(n) || n < 0 || n > 100) return "Must be between 0 and 100";
    return null;
  },
  // collect errors: run rules and discard nulls
  run: (rules) => {
    const errors = {};
    for (const [field, ...fns] of rules) {
      for (const fn of fns) {
        const err = fn();
        if (err) { errors[field] = err; break; }
      }
    }
    return errors;
  },
};


// Block e/E/+/- keys in number inputs (prevents scientific notation entry)
export const blockSci = e => { if (["e","E","+","-"].includes(e.key)) e.preventDefault(); };

// amount paid must be a non-negative number no larger than the amount due
export const paidRule = (paid, due) => {
  if (paid === "" || paid == null) return null;
  const nn = V.nonNegNum(paid);
  if (nn) return nn;
  if (Number(paid) > Number(due || 0) + OWED_EPS) return "Cannot be more than the amount due";
  return null;
};
