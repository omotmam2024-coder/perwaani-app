import { useMemo, useState } from "react";
import { MessagePanel } from "../components/MessagePanel";
import { ConfirmModal, Drawer, Icon, PageHead, RegisterEmpty, RegisterTools } from "../components/ui";
import { customersOf } from "../lib/customers";
import { fmt, niceDate } from "../lib/format";
import { sb } from "../lib/supabase";


/* ══════════════════════════════════════════════
   CUSTOMERS
   Everything one person has sent or booked, and what they owe.
══════════════════════════════════════════════ */
const amounts = m => Object.entries(m).map(([cur, n]) => `${cur} ${fmt(n)}`);
const Amounts = ({ of, none = "—" }) => amounts(of).length ? amounts(of).map(t => <div key={t}>{t}</div>) : none;

export function Customers({ cargo, tickets, bookings, transfers, known, onMerged, toast, can }) {
  const [search, setSearch] = useState(""), [owedOnly, setOwedOnly] = useState(false);
  const [openId, setOpenId] = useState(null), [other, setOther] = useState(""), [asking, setAsking] = useState(false), [busy, setBusy] = useState(false);
  const all = useMemo(() => customersOf({ cargo, tickets, bookings, transfers }, known), [cargo, tickets, bookings, transfers, known]);
  const owing = all.filter(c => Object.keys(c.owed).length);
  const q = search.trim().toLowerCase();
  const list = (owedOnly ? owing : all).filter(c => [c.name, ...c.names, ...c.entries.map(e => e.phone)].some(v => String(v ?? "").toLowerCase().includes(q)));
  const open = all.find(c => c.id === openId), twin = all.find(c => String(c.id) === other);
  const [messaging, setMessaging] = useState(false);
  const senders = all.filter(c => c.entries.some(e => e.kind === "Cargo"))
    .map(c => ({ id: c.id, name: c.name, phone: c.phone, note: `${c.entries.length} ${c.entries.length === 1 ? "record" : "records"}` }));
  const show = id => { setOpenId(id); setOther(""); };

  const merge = async () => {
    setAsking(false); setBusy(true);
    try {
      await sb.rpc("merge_customers", { p_keep: open.id, p_merge: twin.id });
      onMerged(open.id, twin.id);
      setOther("");
      toast(`${twin.name} is now part of ${open.name}`, "success");
    } catch (e) { toast("Couldn't join them: " + e.message, "error"); }
    setBusy(false);
  };

  return (
    <div>
      <PageHead title="Customers" meta={<><strong>{all.length}</strong> {all.length===1?"customer":"customers"}, <strong>{owing.length}</strong> still {owing.length===1?"owes":"owe"} money</>}>
        <RegisterTools search={search} setSearch={setSearch} placeholder="Search name or phone" owedOnly={owedOnly} setOwedOnly={setOwedOnly}/>
        {can("create") && senders.length>0 && <button type="button" className="btn btn-secondary" onClick={()=>setMessaging(true)}><Icon name="message" size={16}/>Message customers</button>}
      </PageHead>
      {list.length===0 ? (
        <RegisterEmpty icon="users" filtered={all.length>0} title="No customers yet" body="People appear here by themselves when you receive their cargo, book their flight or send their money."/>
      ) : (
        <div className="panel"><div className="table-wrap register"><table>
          <thead><tr><th>Customer</th><th className="r c-ph">Records</th><th className="c-ph">Latest</th><th className="r c-ph">Total</th><th className="r">Owes</th></tr></thead>
          <tbody>{list.map(c => (
            <tr key={c.id}>
              <td><button type="button" className="link-name" onClick={()=>show(c.id)}>{c.name}</button>
                {c.names.length>0 && <div className="who-sub">also {c.names.join(", ")}</div>}<div className="who-sub">{c.phone}</div>
                <div className="who-sub s-ph">{c.entries.length} {c.entries.length===1?"record":"records"}, latest {niceDate(c.last)}</div></td>
              <td className="r amt c-ph">{c.entries.length}</td>
              <td className="date c-ph">{niceDate(c.last)}</td>
              <td className="r amt c-ph"><Amounts of={c.billed}/></td>
              <td className={`r amt ${Object.keys(c.owed).length?"owed":"settled"}`}><Amounts of={c.owed} none="Nothing"/></td>
            </tr>))}</tbody>
        </table></div></div>
      )}

      {messaging && <MessagePanel kind="cargo" people={senders} onClose={()=>setMessaging(false)}/>}

      {open && (
        <Drawer title={open.name} focus=".drawer-head button" onClose={()=>setOpenId(null)} footer={<><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={()=>setOpenId(null)}>Close</button></>}>
          {/* nothing here is a form to lose, so closing never asks */}
          <div onInput={e=>e.stopPropagation()}>
            <dl className="cust-facts">
              <div><dt>Phone</dt><dd>{open.phone||"—"}</dd></div>
              <div><dt>Total</dt><dd><Amounts of={open.billed}/></dd></div>
              <div><dt>Owes</dt><dd className={Object.keys(open.owed).length?"owed":""}><Amounts of={open.owed} none="Nothing"/></dd></div>
            </dl>
            {open.names.length>0 && <p className="who-sub">Also written as {open.names.join(", ")}</p>}
            <ul className="cust-list">{open.entries.map(e => (
              <li key={e.kind+e.r.id}>
                <div><b>{e.kind}</b><div className="who-sub">{e.text}</div><div className="who-sub">{niceDate(e.date)}</div></div>
                <div className="r">{e.off ? <span className="who-sub">Cancelled</span> : <><b>{e.cur} {fmt(e.billed)}</b><div className={`who-sub ${e.owed>0.005?"owed":""}`}>{e.owed>0.005?`owes ${e.cur} ${fmt(e.owed)}`:"Paid"}</div></>}</div>
              </li>))}</ul>
            {can("edit") && all.length>1 && (
              <div className="cust-merge">
                <label htmlFor="cust-twin">Is this person listed twice?</label>
                <p className="who-sub">Choose the other spelling to join it to {open.name}.</p>
                <div className="cust-merge-row">
                  <select id="cust-twin" className="select" value={other} onChange={e=>setOther(e.target.value)}>
                    <option value="">Choose a customer</option>
                    {all.filter(c=>c.id!==open.id).map(c=><option key={c.id} value={c.id}>{c.name}{c.phone?`, ${c.phone}`:""}</option>)}
                  </select>
                  <button type="button" className="btn btn-secondary" disabled={!twin||busy} onClick={()=>setAsking(true)}>{busy?"Joining…":"Join"}</button>
                </div>
              </div>
            )}
          </div>
        </Drawer>
      )}
      {asking && twin && <ConfirmModal title={`Are ${twin.name} and ${open.name} the same person?`} icon="users" confirmLabel="Yes, join them"
        message={`Everything recorded for ${twin.name} will be listed under ${open.name}. The names written on the records don't change. This can't be undone in the app.`}
        onConfirm={merge} onCancel={()=>setAsking(false)}/>}
    </div>
  );
}
