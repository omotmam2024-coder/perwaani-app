import { niceDate } from "./format";

// Messages through ordinary WhatsApp: a wa.me link opens the app (or WhatsApp
// Web) with the number and text filled in, and the person presses Send there.
// Nothing is sent from here, and no Business account is involved.

// The number as WhatsApp wants it: country code first, digits only. A local
// number is South Sudan's (+211). "" when it can't be a full number.
export function waNumber(phone) {
  const raw = String(phone ?? "").trim();
  let d = raw.replace(/\D/g, "");
  const abroad = raw.startsWith("+") || d.startsWith("00");
  d = d.replace(/^00/, "").replace(/^(211|251)0(\d{9})$/, "$1$2");
  if (abroad) return /^[1-9]\d{8,14}$/.test(d) ? d : "";
  if (/^0?9\d{8}$/.test(d)) return "211" + d.slice(-9);
  return /^(211|251)\d{9}$/.test(d) ? d : "";
}

export const waLink = (phone, text) => {
  const n = waNumber(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : "";
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export function longDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || "");
  return m ? `${DAYS[new Date(Date.UTC(+m[1], m[2] - 1, +m[3])).getUTCDay()]}, ${niceDate(d)}` : "";
}

const SIGNED = "Perwaani General Trading\nJuba Airport Road\n+211 920 000 149";

// [name], [trip] and [booking] are filled in for each person
export const flightText = ({ date, time, checkIn }) => [
  "Hello [name], this is Perwaani.",
  `Your flight[trip] leaves on *${longDate(date) || "(date)"}*${time ? ` at *${time}*` : ""}.${checkIn ? ` Please check in by *${checkIn}*.` : ""}`,
  "Your booking number is [booking]. Please bring your ID or passport.",
  "If your plans have changed, reply to this message or call us.",
  SIGNED,
].join("\n\n");

export const cargoText = ({ date, bringBy }) => [
  "Hello [name], this is Perwaani.",
  "Thank you for sending your goods with us.",
  `Our next cargo from Juba to Pochalla leaves on *${longDate(date) || "(date)"}*.${bringBy ? ` Please bring your goods by *${longDate(bringBy)}*.` : ""}`,
  "Are you sending anything this time? Reply with what it is and how many bags.",
  SIGNED,
].join("\n\n");

const tidy = v => String(v ?? "").trim().replace(/\s+/g, " ");
// Done in one pass, so a name that looks like a placeholder is left alone
export const fillIn = (text, p) => text.replace(/\[(name|trip|booking)\]/g, (_, k) => ({
  name: tidy(p.name) || "customer",
  trip: tidy(p.from) && tidy(p.to) ? ` from ${tidy(p.from)} to ${tidy(p.to)}` : "",
  booking: tidy(p.booking) || "on your ticket",
})[k]);
