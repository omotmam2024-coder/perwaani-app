import { useCallback, useEffect, useState } from "react";
import { ConfirmModal, Drawer, ErrorSummary, Field, Icon, PageHead, SaveButton, ctl } from "../components/ui";
import { SUPABASE_KEY, SUPABASE_URL, changedRows } from "../lib/supabase";
import { V } from "../lib/validate";


/* ══════════════════════════════════════════════
   USER MANAGEMENT  (Admin only)
══════════════════════════════════════════════ */
export const ROLES = [
  { id:"admin",   label:"Admin",   desc:"Everything, including deleting records and managing users." },
  { id:"manager", label:"Manager", desc:"View, create and edit records. Can't delete or manage users." },
  { id:"staff",   label:"Staff",   desc:"View and create records. Can't edit or delete." },
  { id:"viewer",  label:"Viewer",  desc:"Read-only access to every page." },
];

export const ROLE_TONE = { admin:"info", manager:"info", staff:"neutral", viewer:"neutral" };

export const roleLabel = r => (ROLES.find(x => x.id === r) || ROLES[3]).label;


// Adding and removing users goes through the admin-users Edge Function
// (supabase/functions/admin-users), which checks the caller is an admin and
// uses the service-role key on the server.
export const ADMIN_USERS_MISSING = "Adding and removing users needs the admin-users function. An administrator needs to deploy it: see supabase/functions/admin-users/README.md.";

export async function callAdminUsers(token, body) {
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/admin-users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch { throw new Error("Couldn't reach Supabase. Check your connection and try again."); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 404 && !data.error) throw new Error(ADMIN_USERS_MISSING);
  if (!res.ok) throw new Error(data.error || data.message || data.msg || `The request failed (${res.status}).`);
  return data;
}


export function UserManagement({ session, toast }) {
  const emptyUser = { email:"", full_name:"", password:"", role:"staff" };
  const [users, setUsers]       = useState([]);
  const [loading, setLoading]   = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving]     = useState(false);
  const [form, setForm]         = useState(emptyUser);
  const [errors, setErrors]     = useState({});
  const [confirmDelete, setConfirmDelete] = useState(null);
  const set = (k,v) => setForm(f=>({...f,[k]:v}));
  const authHeaders = { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${session.token}` };

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/app_users?select=*&order=created_at.desc`, {
        headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${session.token}` },
      });
      const data = await res.json();
      setUsers(Array.isArray(data) ? data : []);
    } catch(e) { toast("Couldn't load users. Check your connection and reload the page.","error"); }
    setLoading(false);
  }, [session.token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(()=>{ loadUsers(); },[loadUsers]);

  const closeForm = () => { setShowForm(false); setErrors({}); setForm(emptyUser); };

  const validate = () => {
    const e = V.run([
      ["full_name", () => V.required(form.full_name), () => V.minLen(form.full_name, 2)],
      ["email",     () => V.email(form.email)],
      ["password",  () => (!form.password || form.password.length < 6) ? "Use at least 6 characters" : null],
    ]);
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const createUser = async (ev) => {
    ev && ev.preventDefault();
    if (!validate()) return;
    setSaving(true);
    try {
      // The admin-users Edge Function creates the login and the profile on the
      // server, so public sign-up can stay switched off in Supabase.
      await callAdminUsers(session.token, { action: "create", email: form.email.trim(), full_name: form.full_name.trim(), password: form.password, role: form.role });
      toast(`${form.full_name.trim()} added. They can sign in now.`, "success");
      closeForm();
      loadUsers();
    } catch(e) {
      toast(e.message, "error");
    }
    setSaving(false);
  };

  const changeRole = async (userId, newRole) => {
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/app_users?id=eq.${userId}`, {
        method: "PATCH",
        headers: { "Content-Type":"application/json", ...authHeaders, "Prefer":"return=representation" },
        body: JSON.stringify({ role: newRole }),
      });
      await changedRows(res);
      setUsers(u => u.map(x => x.id===userId ? {...x, role:newRole} : x));
      toast(`Role changed to ${roleLabel(newRole)}`,"success");
    } catch(e) { toast("Couldn't change the role: "+e.message,"error"); }
  };

  const confirmDeleteUser = async () => {
    const u = confirmDelete;
    setConfirmDelete(null);
    try {
      // Removes the profile and the login itself, so they can't sign in at all
      const out = await callAdminUsers(session.token, { action: "delete", id: u.id });
      toast(out.warning || "User removed", out.warning ? "info" : "success");
      loadUsers();
    } catch(e) { toast("Couldn't remove the user: "+e.message,"error"); }
  };

  return (
    <div>
      {confirmDelete && (
        <ConfirmModal
          title="Remove this user?"
          message={`${confirmDelete.full_name || confirmDelete.email} will no longer be able to sign in to Perwaani. This can't be undone.`}
          confirmLabel="Remove user"
          onConfirm={confirmDeleteUser}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
      <PageHead title="Users" meta={<><strong>{users.length}</strong> {users.length===1?"person has":"people have"} access</>}>
        <button type="button" className="btn btn-primary" onClick={()=>setShowForm(true)}><Icon name="plus" size={16}/>Add user</button>
      </PageHead>
      <div className="panel">
        {loading ? <div className="loading"><span className="spinner"/></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th className="c-ph">Email</th><th>Role</th><th className="r"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {users.map(u=>{
                const self = u.auth_id===session.userId;
                return (
                  <tr key={u.id}>
                    <td className="who">{u.full_name||"—"}{self&&<span className="pill neutral you">You</span>}<div className="who-sub s-ph">{u.email}</div></td>
                    <td className="muted c-ph">{u.email}</td>
                    <td>
                      {self ? <span className={`pill ${ROLE_TONE[u.role]||"neutral"}`}>{roleLabel(u.role)}</span> : (
                        <select className="select" style={{width:140,minHeight:34}} value={u.role} aria-label={`Role for ${u.full_name||u.email}`} onChange={e=>changeRole(u.id,e.target.value)}>
                          {ROLES.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
                        </select>
                      )}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="icon-btn danger" onClick={()=>setConfirmDelete(u)} disabled={self} aria-label={`Remove ${u.full_name||u.email}`} title={self?"You can't remove yourself":"Remove"}><Icon name="trash" size={16}/></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
        <ul className="role-list">
          {ROLES.map(r=><li key={r.id}><b>{r.label}</b>{r.desc}</li>)}
        </ul>
      </div>

      {showForm && (
        <Drawer title="Add a user" onClose={closeForm} footer={<><span className="spacer"/><button type="button" className="btn btn-secondary" onClick={closeForm}>Cancel</button><SaveButton saving={saving} label="Add user" form="user-form"/></>}>
          <form id="user-form" onSubmit={createUser} noValidate>
            <div className="notice">
              <strong>Before you add someone:</strong> in Supabase, open Authentication, then Settings, and turn off &ldquo;Enable email confirmations&rdquo;. Otherwise the new account can&rsquo;t sign in.
            </div>
            <ErrorSummary errors={errors}/>
            <div className="fields">
              <Field id="u-name" label="Full name" required error={errors.full_name} span>
                <input {...ctl("u-name",errors.full_name)} value={form.full_name} onChange={e=>set("full_name",e.target.value)} autoComplete="off"/>
              </Field>
              <Field id="u-email" label="Email address" required error={errors.email} span>
                <input {...ctl("u-email",errors.email)} type="email" value={form.email} onChange={e=>set("email",e.target.value)} autoComplete="off"/>
              </Field>
              <Field id="u-pw" label="Temporary password" required error={errors.password} hint="At least 6 characters. Share it with them privately." span>
                <input {...ctl("u-pw",errors.password)} type="password" value={form.password} onChange={e=>set("password",e.target.value)} autoComplete="new-password"/>
              </Field>
              <Field id="u-role" label="Role" hint={ROLES.find(r=>r.id===form.role)?.desc} span>
                <select {...ctl("u-role",null,"select")} value={form.role} onChange={e=>set("role",e.target.value)}>
                  {ROLES.map(r=><option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </Field>
            </div>
          </form>
        </Drawer>
      )}
    </div>
  );
}
