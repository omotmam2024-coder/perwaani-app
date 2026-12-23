import { useState } from "react";
import { cargoText, fillIn, flightText, waLink, waNumber } from "../lib/whatsapp";
import { niceDate, today } from "../lib/format";
import { Drawer, Field, Icon, ctl } from "./ui";

// Writes one message and opens it in WhatsApp for each person, who is then
// sent it by hand. people: [{ id, name, phone, note, from, to, booking, date }]
// one: the panel was opened for a single person, whose number can be corrected.
export function MessagePanel({ kind, people, one, start = {}, onClose }) {
  const flight = kind === "flight";
  const [when, setWhen] = useState({ date: "", time: "", checkIn: "", bringBy: "", ...start });
  const [own, setOwn] = useState(null);            // the text, once someone has changed it
  const [phone, setPhone] = useState(one ? people[0].phone || "" : "");
  const [search, setSearch] = useState("");
  const [opened, setOpened] = useState(() => new Set());
  const text = own ?? (flight ? flightText(when) : cargoText(when));
  const set = k => ({ value: when[k], onChange: e => setWhen(w => ({ ...w, [k]: e.target.value })) });

  const wait = !when.date ? "Enter the date first." : when.date < today() ? "That date has passed. Enter the new date." : "";
  const q = search.trim().toLowerCase();
  const numberOf = p => one ? phone : p.phone;
  // For a flight: whoever is booked for that day, or has no departure date yet
  const list = people
    .filter(p => one || !flight || !when.date || !p.date || p.date === when.date)
    .filter(p => !q || `${p.name} ${p.phone} ${p.booking || ""}`.toLowerCase().includes(q))
    .sort((a, b) => !!waNumber(numberOf(b)) - !!waNumber(numberOf(a)) || (flight ? !!b.date - !!a.date : 0));
  const reachable = list.filter(p => waNumber(numberOf(p))).length;

  return (
    <Drawer title={one ? `Message ${people[0].name}` : flight ? "Message passengers" : "Message customers"} onClose={onClose}
      footer={<><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={onClose}>Close</button></>}>
      <fieldset className="fieldset"><legend>{flight ? "Flight" : "Cargo departure"}</legend><div className="fields">
        <Field id="wa-date" label={flight ? "Departure date" : "Leaves on"} required><input {...ctl("wa-date")} type="date" min={today()} {...set("date")}/></Field>
        {flight ? <>
          <Field id="wa-time" label="Departure time"><input {...ctl("wa-time")} type="time" {...set("time")}/></Field>
          <Field id="wa-in" label="Check in by"><input {...ctl("wa-in")} type="time" {...set("checkIn")}/></Field>
        </> : <Field id="wa-by" label="Bring goods by"><input {...ctl("wa-by")} type="date" min={today()} {...set("bringBy")}/></Field>}
        {one && <Field id="wa-phone" label="WhatsApp number" hint={waNumber(phone) ? `Sends to +${waNumber(phone)}` : "Enter a full number, such as 0920 000 149 or +251 …"}><input {...ctl("wa-phone")} type="tel" value={phone} onChange={e => setPhone(e.target.value)}/></Field>}
      </div></fieldset>
      <fieldset className="fieldset"><legend>Message</legend>
        <label className="sr-only" htmlFor="wa-text">Message</label>
        <textarea {...ctl("wa-text")} className="input wa-text" rows={12} value={text} onChange={e => setOwn(e.target.value)}/>
        <p className="who-sub wa-note">{own === null ? "[name] and the other words in brackets are filled in for each person." : <>You changed the text, so new dates above won&rsquo;t change it. <button type="button" className="link-name" onClick={() => setOwn(null)}>Start again</button></>}</p>
      </fieldset>
      <fieldset className="fieldset"><legend>Send</legend>
        <p className="who-sub wa-note">WhatsApp opens with the message ready. Press Send there, then come back for the next person.</p>
        {!one && <input className="input wa-search" type="search" placeholder="Search name or phone" aria-label="Search people" value={search} onChange={e => setSearch(e.target.value)}/>}
        {!one && <p className="who-sub wa-note" role="status">{reachable} of {list.length} can be messaged</p>}
        {wait && <p className="wa-wait" role="status">{wait}</p>}
        <ul className="wa-list">{list.map(p => {
          const link = waLink(numberOf(p), fillIn(text, p)), done = opened.has(p.id);
          return (
            <li key={p.id}>
              <div><b>{p.name || "—"}</b><div className="who-sub">{[numberOf(p), p.note, flight && (p.date ? niceDate(p.date) : "no departure date")].filter(Boolean).join(", ")}</div></div>
              {!link ? <span className="who-sub">{String(numberOf(p) || "").trim() ? "Check number" : "No number"}</span>
                : wait ? <button type="button" className="btn btn-secondary btn-sm" disabled title={wait}>WhatsApp</button>
                : <a className={`btn btn-sm ${done ? "btn-secondary" : "btn-primary"}`} href={link} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${p.name}${done ? ", opened" : ""}`}
                    onClick={() => setOpened(s => new Set(s).add(p.id))}><Icon name={done ? "check" : "message"} size={16}/>{done ? "Opened" : "WhatsApp"}</a>}
            </li>);
        })}</ul>
      </fieldset>
    </Drawer>
  );
}
