import { OWED_EPS, calcBal, calcPaid, fmt } from "../lib/format";
import { curName, owedOf, paidByCustomer } from "../lib/transfers";


/* ══════════════════════════════════════════════
   PRINT SYSTEM
   Every value from a record goes through esc(): the print window shares this
   site's origin, so unescaped text could run script with access to the session.
══════════════════════════════════════════════ */
export const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));


// Archivo for the app; Noto Naskh Arabic for the Arabic labels on the transfer receipt
export const FONT_HREF = "https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&family=Noto+Naskh+Arabic:wght@500;700&display=swap";


export const PRINT_STYLES = `*{box-sizing:border-box;margin:0;padding:0}
body{font-family:"Archivo",Arial,sans-serif;background:#fff;color:#16204a;padding:10mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}
@page{size:A4;margin:0}@media print{body{padding:12mm}}
.invoice-paper{max-width:820px;margin:0 auto;background:#fff;color:#16204a;padding:8px 4px;font-size:13px}
.inv-header{display:flex;justify-content:space-between;align-items:flex-start;gap:20px;padding-bottom:20px;border-bottom:3px solid #2b3990}
.inv-brand{display:flex;align-items:center;gap:14px}.inv-logo{width:60px;height:68px;object-fit:contain}
.inv-company-name{font-stretch:125%;font-size:22px;font-weight:800;color:#2b3990;letter-spacing:.03em}
.inv-company-sub{font-weight:600;font-size:13px}.inv-address{font-size:12px;line-height:1.6;color:#4a5478}
.inv-meta{text-align:right}.inv-kind{font-size:12px;color:#6b7493}
.inv-no{font-stretch:125%;font-size:24px;font-weight:800;font-variant-numeric:tabular-nums}
.inv-label{font-size:11px;color:#6b7493;margin-top:8px}.inv-val{font-size:13px;font-weight:600}
.inv-bill-grid{display:grid;grid-template-columns:1fr 1fr;gap:20px;padding:20px 0;border-bottom:1px solid #e8ebf2}
.inv-bill-name{font-size:15px;font-weight:700;margin-top:2px}.inv-bill-sub{font-size:12px;color:#4a5478}
.inv-table{width:100%;border-collapse:collapse;margin-top:16px}
.inv-table th{background:#f3f5f9;color:#4a5478;padding:8px 10px;font-size:11px;font-weight:700;text-align:left;border-bottom:1px solid #d8dde8;white-space:nowrap}
.inv-table td{padding:9px 10px;font-size:12px;border-bottom:1px solid #e8ebf2;font-variant-numeric:tabular-nums}
.inv-table tfoot td{border-bottom:none;padding:6px 10px;font-size:13px}
.inv-table tfoot tr.grand td{border-top:2px solid #16204a;font-size:16px;font-weight:800;color:#2b3990;padding-top:12px}
.inv-footer{margin-top:32px;text-align:center;font-size:11px;color:#6b7493;border-top:1px solid #e8ebf2;padding-top:12px;line-height:1.7}
.ticket{max-width:680px;margin:0 auto;border:1px solid #d8dde8;border-radius:10px;overflow:hidden;color:#16204a}
.tk-head{background:#16204a;color:#c9cfe6;padding:16px 22px;display:flex;justify-content:space-between;align-items:center;gap:16px}
.tk-brand{display:flex;align-items:center;gap:12px}.tk-logo{width:44px;height:50px;background:#fff;border-radius:6px;padding:3px;object-fit:contain}
.tk-company{font-stretch:125%;font-weight:800;font-size:18px;color:#fff;letter-spacing:.03em}.tk-sub{font-size:11px}
.tk-kind{font-size:11px;text-align:right}
.tk-tag{display:inline-block;margin-top:4px;background:#fff;color:#16204a;font-weight:800;font-size:18px;padding:2px 12px 2px 14px;border-radius:4px;border-left:5px solid #ffd900;font-variant-numeric:tabular-nums}
.tk-route{display:flex;align-items:center;gap:18px;padding:22px;border-bottom:1px dashed #d8dde8}
.tk-stop-label{font-size:11px;color:#6b7493}.tk-stop{font-stretch:125%;font-weight:800;font-size:28px;text-transform:uppercase;letter-spacing:.03em;line-height:1.1}
.tk-line{flex:1;display:flex;align-items:center;gap:8px;color:#1c8fcb;font-size:18px}.tk-line::before,.tk-line::after{content:"";flex:1;height:2px;background:#1c8fcb;opacity:.5}
.tk-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px 18px;padding:18px 22px}
.tk-cell-label{font-size:11px;color:#6b7493}.tk-cell-val{font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}
.tk-total{display:flex;justify-content:space-between;align-items:center;padding:14px 22px;background:#f3f5f9;border-top:1px solid #d8dde8}
.tk-total-label{font-size:12px;color:#4a5478}.tk-total-val{font-stretch:125%;font-size:22px;font-weight:800;font-variant-numeric:tabular-nums}
.tk-paid{font-size:12px;color:#4a5478;text-align:right}
.tk-foot{padding:10px 22px;font-size:11px;color:#6b7493;text-align:center;border-top:1px solid #e8ebf2;line-height:1.7}
.sf{position:relative;width:780px;margin:24px auto;background:#fff;border:1px solid #d5d9e2;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-family:"Times New Roman",Georgia,serif;color:#1d1d24}
.sf-head{display:flex;gap:18px;padding:22px 26px 6px}
.sf-brand{flex:0 0 120px;text-align:center}
.sf-logo{width:110px;height:auto;display:block;margin:0 auto}
.sf-no{font-weight:700;font-size:20px;margin-top:6px}
.sf-no span{color:#c8553d;font-family:Archivo,Arial,sans-serif;font-weight:500}
.sf-title{flex:1;text-align:center}
.sf-company{font-family:Archivo,"Arial Black",Arial,sans-serif;font-stretch:112%;font-weight:900;font-size:26px;line-height:1.15;color:#1f5fbf;letter-spacing:.01em}
.sf-kind-row{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:14px}
.sf-kind{display:flex;gap:26px;align-items:center;border:2px solid #3a3f4a;border-radius:22px;padding:5px 22px;background:linear-gradient(90deg,#fff 0%,#e4e6ea 100%);font-weight:700;font-size:19px}
.sf-kind-ar{font-family:"Noto Naskh Arabic",serif;font-size:19px}
.sf-date{display:flex;align-items:baseline;gap:6px;flex:1;min-width:190px}
.sf-body{position:relative;padding:4px 26px 14px}
.sf-row{display:flex;align-items:baseline;gap:6px;margin-top:11px;font-size:18px}
.sf-en{font-weight:700;white-space:nowrap}
.sf-ar{font-family:"Noto Naskh Arabic",serif;font-weight:700;font-size:16px;white-space:nowrap}
.sf-val{flex:1;min-width:40px;border-bottom:2px dotted #3a3f4a;padding:0 8px 1px;font-family:Archivo,Arial,sans-serif;font-size:16px;font-weight:600;color:#1b2f8a;font-variant-numeric:tabular-nums}
.sf-small{font-size:12px;font-weight:500;color:#4a5478}
.sf-small.sf-owed{color:#c1352b;font-weight:600}
.sf-gap{margin-left:18px}
.sf-code-wrap{font-family:Archivo,Arial,sans-serif;font-size:12px;color:#4a5478;white-space:nowrap;margin:0 6px}
.sf-code{display:inline-block;margin-left:4px;padding:2px 8px;border:2px solid #1d1d24;border-radius:4px;font-size:18px;letter-spacing:.16em;color:#1d1d24}
.sf-stamp{position:absolute;right:60px;top:6px;width:150px;height:150px;border:4px double rgba(200,40,40,.55);border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;transform:rotate(-14deg);color:rgba(200,40,40,.6);font-family:Archivo,Arial,sans-serif;pointer-events:none}
.sf-stamp span{font-size:38px;font-weight:900;letter-spacing:.06em}
.sf-stamp small{font-size:13px;font-weight:700}
.sf-stamp.void{font-size:22px;font-weight:900;letter-spacing:.06em}
.sf-paidout{margin-top:12px;font-family:Archivo,Arial,sans-serif;font-size:13px;font-weight:600;color:#1d7f48}
.sf-foot{display:flex;align-items:center;justify-content:space-around;gap:18px;padding:8px 26px;background:#8b9099;color:#fff;font-family:Archivo,Arial,sans-serif;font-size:14px;font-weight:600}
.sf-phones{line-height:1.25}
.sf-note{padding:7px 26px 9px;font-family:Archivo,Arial,sans-serif;font-size:11px;color:#6b7493;text-align:center}
@media print{.sf{margin:0 auto;border:none}}`;


// The logo in printed pages: an absolute address, because the print window starts empty.
export const printLogoUrl = () => `${window.location.origin}${import.meta.env.BASE_URL}logo.png`;


// content may be HTML or a promise of HTML (for a receipt that needs data
// fetched first). The window opens straight away so pop-up blockers allow it.
// Returns a promise that rejects if the content couldn't be prepared.
export function printInNewWindow(content, extraStyles = "") {
  const win = window.open("","_blank","width=900,height=700");
  if (!win) { alert("Allow pop-ups for this site to print."); return Promise.resolve(); }
  if (typeof content === "string") { writeAndPrint(win, content, extraStyles); return Promise.resolve(); }
  win.document.write(`<!DOCTYPE html><title>Perwaani</title><p style="font:15px sans-serif;padding:24px">Preparing the receipt…</p>`);
  return Promise.resolve(content).then(
    html => writeAndPrint(win, html, extraStyles),
    err => { win.close(); throw err; },
  );
}


// The full print document. The report preview uses the same string, so it matches the paper.
export const buildPrintDocument = (html, extraStyles = "") =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Perwaani</title><link rel="stylesheet" href="${FONT_HREF}"><style>${PRINT_STYLES}</style>${extraStyles ? `<style>${extraStyles}</style>` : ""}</head><body>${html}</body></html>`;


export function writeAndPrint(win, html, extraStyles = "") {
  win.document.open();
  win.document.write(buildPrintDocument(html, extraStyles));
  win.document.close();
  win.focus();
  // Print once the logo and font have loaded (or failed), so neither is missing from the paper.
  const imgs = [...win.document.images];
  const loaded = Promise.all([
    ...imgs.map(i => i.complete ? null : new Promise(r => { i.onload = i.onerror = r; })),
    win.document.fonts ? win.document.fonts.ready : null,
  ]);
  Promise.race([loaded, new Promise(r => setTimeout(r, 3000))]).then(() => setTimeout(() => win.print(), 200));
}


export const COMPANY_ADDRESS = "Juba Airport Road, South Sudan";

export const COMPANY_CONTACT = "perwaani2023@gmail.com &nbsp; +211 (0) 920 000 149";


// What is left to pay; tax comes on top of the amount the customer was billed
export const invoiceDue = p => p.paid == null ? 0 : Math.max(0, Math.round((Number(p.grand) - Number(p.paid)) * 100) / 100);

export function buildInvoiceHTML(p) {
  const cy = esc(p.currency || "$");
  const lines = p.lines.map((l,i)=>`<tr><td>${i+1}</td><td>${esc(l.desc||"—")}</td><td>${esc(l.date||"—")}</td><td>${esc(l.wt||"—")}</td><td>${cy} ${fmt(l.unitPrice)}</td><td>${esc(l.qty||1)}</td><td style="text-align:right;font-weight:600">${cy} ${fmt(l.amount)}</td></tr>`).join("");
  return `<div class="invoice-paper"><div class="inv-header"><div class="inv-brand"><img class="inv-logo" src="${printLogoUrl()}" alt="Perwaani"><div><div class="inv-company-name">PERWAANI</div><div class="inv-company-sub">General Trading &amp; Investment Co. Ltd</div><div class="inv-address">${COMPANY_ADDRESS}<br>${COMPANY_CONTACT}</div></div></div><div class="inv-meta"><div class="inv-kind">Invoice</div><div class="inv-no">${esc(p.invNo)}</div><div class="inv-label">Date</div><div class="inv-val">${esc(p.invDate)}</div>${p.dueDate?`<div class="inv-label">Due</div><div class="inv-val">${esc(p.dueDate)}</div>`:""}</div></div><div class="inv-bill-grid"><div><div class="inv-label">Bill to</div><div class="inv-bill-name">${esc(p.bill.name||"—")}</div><div class="inv-bill-sub">${esc(p.bill.phone)}</div><div class="inv-bill-sub">${esc(p.bill.route)}</div></div><div><div class="inv-label">Payment</div><div class="inv-bill-sub" style="margin-top:2px">Method: ${esc(p.method||"Cash / Mobile Money")}</div><div class="inv-bill-sub">Reference: ${esc(p.invNo)}</div></div></div><table class="inv-table"><thead><tr><th>#</th><th>Description</th><th>Date</th><th>Wt/kg</th><th>Unit price (${cy})</th><th>Qty</th><th style="text-align:right">Amount (${cy})</th></tr></thead><tbody>${lines}</tbody><tfoot><tr><td colspan="6" style="text-align:right;color:#4a5478">Subtotal</td><td style="text-align:right">${cy} ${fmt(p.subtotal)}</td></tr><tr><td colspan="6" style="text-align:right;color:#4a5478">Tax (${esc(p.taxPct)}%)</td><td style="text-align:right">${cy} ${fmt(p.tax)}</td></tr><tr class="grand"><td colspan="6" style="text-align:right">Grand total (${cy})</td><td style="text-align:right">${cy} ${fmt(p.grand)}</td></tr>${p.paid==null?"":`<tr><td colspan="6" style="text-align:right;color:#4a5478">Paid</td><td style="text-align:right">${cy} ${fmt(p.paid)}</td></tr><tr><td colspan="6" style="text-align:right;font-weight:700">Balance due</td><td style="text-align:right;font-weight:700">${cy} ${fmt(invoiceDue(p))}</td></tr>`}</tfoot></table><div class="inv-footer">Thank you for choosing Perwaani General Trading &amp; Investment Co. Ltd.<br>${invoiceDue(p)>OWED_EPS?`Please pay the balance ${p.dueDate?`by ${esc(p.dueDate)}`:"within 30 days"}.`:"This invoice is official proof of payment."}</div></div>`;
}


export function buildTicketHTML(t) {
  const cell = (label, val) => `<div><div class="tk-cell-label">${label}</div><div class="tk-cell-val">${esc(val||"—")}</div></div>`;
  const bal = calcBal(t.fees, t.amountPaid);
  return `<div class="ticket"><div class="tk-head"><div class="tk-brand"><img class="tk-logo" src="${printLogoUrl()}" alt="Perwaani"><div><div class="tk-company">PERWAANI</div><div class="tk-sub">General Trading &amp; Investment Co. Ltd</div></div></div><div class="tk-kind">${t.paymentStatus==="Cancelled"?"CANCELLED ticket":"Travel ticket"}<br><span class="tk-tag">#${esc(t.ticketNo)}</span></div></div><div class="tk-route"><div><div class="tk-stop-label">From</div><div class="tk-stop">${esc(t.from||"—")}</div></div><div class="tk-line">&#9992;</div><div style="text-align:right"><div class="tk-stop-label">To</div><div class="tk-stop">${esc(t.to||"—")}</div></div></div><div class="tk-grid">${cell("Passenger",t.passengerName)}${cell("Phone",t.phone)}${cell("Date",t.date)}${cell("Flight",t.flightNo)}${cell("Check-in",t.checkInTime)}${cell("Departure",t.departureTime)}${cell("Arrival",t.arrivalTime)}${cell("Baggage",t.weightKg?`${t.weightKg} kg`:"")}</div><div class="tk-total"><div><div class="tk-total-label">Service fee</div><div class="tk-total-val">$ ${fmt(t.fees)}</div></div><div class="tk-paid">Paid $ ${fmt(calcPaid(t.fees,t.amountPaid))}<br>${bal>OWED_EPS?`Balance due $ ${fmt(bal)}`:"Paid in full"}</div></div><div class="tk-foot">${COMPANY_ADDRESS} &nbsp; ${COMPANY_CONTACT}</div></div>`;
}


// Printed transfer receipt: follows Perwaani's paper "Sending Form"
// (docs/reference/sending-form-template.jpg), with English labels on the left
// and the form's Arabic labels on the right.
export const SENDING_FORM_PHONES = ["+211 (0) 920 000 149", "+211 (0) 910 131 930", "+211 (0) 985 719 999"];

export const OFFICE_COUNTRY = { Juba:"South Sudan", Pochalla:"South Sudan", Gambella:"Ethiopia", Pinyudo:"Ethiopia", Abobo:"Ethiopia", Dimma:"Ethiopia" };


export function buildTransferReceiptHTML(t) {
  const row = (en, ar, val, extra = "") => `<div class="sf-row"><span class="sf-en">${en}:</span><span class="sf-val">${val}</span>${extra}<span class="sf-ar" dir="rtl" lang="ar">${ar}:</span></div>`;
  const amt = (cur, n) => `${esc(cur)} ${fmt(n)}`;
  const owed = owedOf(t);
  const serial = (String(t.ref || "").match(/(\d+)$/)?.[1] || "").padStart(4, "0");
  const office = t.senderOffice || "";
  const place = office ? `${office}${OFFICE_COUNTRY[office] ? ` - ${OFFICE_COUNTRY[office]}` : ""}` : "South Sudan";
  const rate = t.sentCurrency === t.payoutCurrency ? "" : ` <span class="sf-small">(rate ${fmt(t.rate)} ${esc(curName(t.sentCurrency))} = 1 ${esc(curName(t.payoutCurrency))})</span>`;
  const amountVal = amt(t.sentCurrency, t.amountSent) + rate
    + (owed > OWED_EPS ? ` <span class="sf-small sf-owed">paid ${amt(t.sentCurrency, paidByCustomer(t))}, balance due ${amt(t.sentCurrency, owed)}</span>` : "");
  const stamp = t.status === "Cancelled" || t.status === "Refunded"
    ? `<div class="sf-stamp void">${esc(t.status.toUpperCase())}</div>`
    : owed <= OWED_EPS ? `<div class="sf-stamp"><span>PAID</span><small>${esc(t.date || "")}</small></div>` : "";
  const paidOut = t.status === "Paid out"
    ? `<div class="sf-paidout">Paid out ${esc(String(t.paidOutAt || "").slice(0, 10))} to ${esc(t.collectorName || t.receiverName)}${t.collectorId ? ` (ID ${esc(t.collectorId)})` : ""}${t.paidOutBy ? ` by ${esc(t.paidOutBy)}` : ""}.</div>` : "";
  return `<div class="sf">`
    + `<div class="sf-head">`
    +   `<div class="sf-brand"><img class="sf-logo" src="${printLogoUrl()}" alt="Perwaani"><div class="sf-no">No. <span>${esc(serial)}</span></div></div>`
    +   `<div class="sf-title"><div class="sf-company">PER WAANI GENERAL TRADING<br>&amp; INVESTMENT CO. LTD</div>`
    +     `<div class="sf-kind-row"><div class="sf-kind"><span>SENDING FORM</span><span dir="rtl" lang="ar" class="sf-kind-ar">ايصال الارسال</span></div>`
    +     `<div class="sf-date"><span class="sf-en">Date:</span><span class="sf-val">${esc(t.date || "")}</span><span class="sf-ar" dir="rtl" lang="ar">التاريخ:</span></div></div></div>`
    + `</div>`
    + `<div class="sf-body">${stamp}`
    +   row("Sender", "الراسل", esc(t.senderName || ""))
    +   row("Contact", "تلفون المرسل", esc(t.senderPhone || ""))
    +   row("Receiver", "المستلم", esc(t.receiverName || ""))
    +   row("Contact", "تلفون المستلم", esc(t.receiverPhone || ""))
    +   row("Amount", "المبلغ", amountVal)
    +   row("Commission", "العمولة", amt(t.sentCurrency, t.fee))
    +   row("Receiver collects", "المبلغ المستلم", `${amt(t.payoutCurrency, t.payoutAmount)} at ${esc(t.receiverOffice || "")}`,
          `<span class="sf-code-wrap">Pickup code <b class="sf-code">${esc(t.pickupCode)}</b></span>`)
    +   `<div class="sf-row sf-last"><span class="sf-en">Cashier Sign:</span><span class="sf-val">${esc(t.receivedBy || "")}</span><span class="sf-ar" dir="rtl" lang="ar">توقيع الصراف:</span>`
    +     `<span class="sf-en sf-gap">Branch:</span><span class="sf-val">${esc(office)}</span><span class="sf-ar" dir="rtl" lang="ar">الفرع:</span></div>`
    +   paidOut
    + `</div>`
    + `<div class="sf-foot"><div class="sf-phones">${SENDING_FORM_PHONES.map(n => `<div>${n}</div>`).join("")}</div><div>perwaani2023@gmail.com</div><div>${esc(place)}</div></div>`
    + `<div class="sf-note">Give the pickup code only to the receiver. Perwaani asks for the code and an ID before paying out.</div>`
    + `</div>`;
}
