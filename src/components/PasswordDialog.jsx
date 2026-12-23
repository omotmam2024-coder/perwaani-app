import { useState } from "react";
import { Field, Icon, ctl } from "./ui";
import { useDialog } from "../lib/hooks";

export const MIN_PASSWORD = 8;
export const passwordRule = v => (!v || v.length < MIN_PASSWORD) ? `Use at least ${MIN_PASSWORD} characters` : null;

// Sets a password. own: the signed-in person's, so the current one is asked for first.
export function PasswordDialog({ title, note, own = false, onSave, onClose }) {
  const [form, setForm] = useState({ current: "", next: "", again: "" });
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const ref = useDialog(onClose, "input");
  const f = k => ({ type: "password", value: form[k], onChange: e => setForm(x => ({ ...x, [k]: e.target.value })) });
  const submit = async e => {
    e.preventDefault();
    if (busy) return;
    const problem = own && !form.current ? "Enter your current password" : passwordRule(form.next)
      || (form.next !== form.again ? "The two new passwords don't match" : own && form.next === form.current ? "Choose a password that's different from the current one" : null);
    if (problem) { setError(problem + "."); return; }
    setBusy(true); setError("");
    try { await onSave(form.next, form.current); }
    catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <div className="dialog-scrim" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="pw-title" ref={ref} onSubmit={submit} noValidate>
        <h2 id="pw-title">{title}</h2>
        {note && <p>{note}</p>}
        {error && <div className="login-error" role="alert" style={{ marginTop: 14 }}>{error}</div>}
        <div className="fields" style={{ marginTop: 16 }}>
          {own && <Field id="pw-current" label="Current password" span><input {...ctl("pw-current")} autoComplete="current-password" {...f("current")}/></Field>}
          <Field id="pw-next" label="New password" hint={`At least ${MIN_PASSWORD} characters`} span><input {...ctl("pw-next")} autoComplete="new-password" {...f("next")}/></Field>
          <Field id="pw-again" label="New password again" span><input {...ctl("pw-again")} autoComplete="new-password" {...f("again")}/></Field>
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-hidden="true"/> : <Icon name="check" size={16}/>}{busy ? "Saving…" : "Save password"}</button>
        </div>
      </form>
    </div>
  );
}
