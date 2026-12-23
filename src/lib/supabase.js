export const SUPABASE_URL = "https://gyxyivbxrheyoisermei.supabase.co";

export const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd5eHlpdmJ4cmhleW9pc2VybWVpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAwNTgxNzcsImV4cCI6MjA5NTYzNDE3N30.Tb_ExY6Uua2oVXwE_tl2GpI9phu1nS9RiZlYKOd5n1g";


// Every database request is made as the signed-in user, never with the anon key
// alone, so the database's row-level security can enforce each user's role.
// (The anon key is public: it ships inside this bundle.)
export const NOT_ALLOWED = "Your account isn't allowed to do this. Ask an administrator to check your role.";

export const NOT_CHANGED = "Nothing was changed. Your role may not allow it, or the record was already removed. Reload the page to see the latest records.";


export class SessionExpired extends Error {}

export function userToken() {
  const token = getSession()?.token;
  if (!token) { clearSession(); window.location.reload(); throw new SessionExpired("Signed out"); }
  return token;
}

export function sbHeaders(extra) {
  return {
    "Content-Type": "application/json",
    "apikey": SUPABASE_KEY,
    "Authorization": `Bearer ${userToken()}`,
    ...extra,
  };
}

// Turn a failed response into a readable error; an expired session sends the user back to sign-in.
export async function sbFail(res) {
  const text = await res.text();
  if (text.includes("JWT expired") || text.includes("PGRST303")) { clearSession(); window.location.reload(); throw new SessionExpired("Session expired"); }
  if (res.status === 401 || res.status === 403 || text.includes("42501") || text.includes("row-level security")) throw new Error(NOT_ALLOWED);
  // PostgREST replies with JSON ({ code, message, details }); show the message, not the raw reply
  let message = text;
  try { const body = JSON.parse(text); message = [body.message, body.details].filter(Boolean).join(" ") || text; } catch { /* not JSON */ }
  throw new Error(message);
}

// With row-level security, a blocked update or delete succeeds with zero rows. Treat that as a failure.
export async function changedRows(res) {
  if (!res.ok) await sbFail(res);
  const rows = await res.json();
  if (Array.isArray(rows) && rows.length === 0) throw new Error(NOT_CHANGED);
  return rows;
}

export const byId = id => `id=eq.${encodeURIComponent(id)}`;

// PostgREST answers at most 1000 rows per request; registers are read page by page.
export const PAGE_SIZE = 1000;

// Characters that have a meaning inside a PostgREST or=(...) filter. A search for
// "Deng, Juba" would otherwise break the query and find nothing.
export const searchTerm = q => q.replace(/[,()"\\*:]/g, " ").replace(/\s+/g, " ").trim();


export const sb = {
  // columns: which columns to read (default all). A table may hide some, as
  // transfers hides the pickup code.
  async select(table, search = "", columns = "") {
    // id breaks ties between rows saved in the same instant, so pages never overlap or skip
    let url = `${SUPABASE_URL}/rest/v1/${table}?order=created_at.desc,id.desc${columns ? `&select=${columns}` : ""}`;
    search = searchTerm(search);
    if (search) {
      const cols = {
        cargo:    ["sender_name","receiver_name"],
        tickets:  ["passenger_name"],
        bookings: ["passenger_name"],
      }[table] || [];
      if (cols.length) url += `&or=(${cols.map(c=>`${c}.ilike.*${encodeURIComponent(search)}*`).join(",")})`;
    }
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const res = await fetch(url, { headers: sbHeaders({ "Range-Unit":"items", "Range":`${from}-${from + PAGE_SIZE - 1}` }) });
      if (!res.ok) await sbFail(res);
      const page = await res.json();
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  },
  // Rows where one column equals a value.
  async selectWhere(table, col, value) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${col}=eq.${encodeURIComponent(value)}`, { headers: sbHeaders() });
    if (!res.ok) await sbFail(res);
    return res.json();
  },
  async insert(table, row, columns = "") {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}${columns ? `?select=${columns}` : ""}`, { method:"POST", headers:sbHeaders({ "Prefer":"return=representation" }), body:JSON.stringify(row) });
    if (!res.ok) await sbFail(res);
    return res.json();
  },
  async update(table, id, row, columns = "") {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${byId(id)}${columns ? `&select=${columns}` : ""}`, { method:"PATCH", headers:sbHeaders({ "Prefer":"return=representation" }), body:JSON.stringify(row) });
    return changedRows(res);
  },
  // Call a database function (POST /rpc/<fn>) as the signed-in user.
  async rpc(fn, args) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, { method:"POST", headers:sbHeaders(), body:JSON.stringify(args) });
    if (!res.ok) await sbFail(res);
    // A function that returns void answers 204 with no body.
    const t = await res.text();
    return t ? JSON.parse(t) : null;
  },
  async remove(table, id) {
    // Only the id comes back: enough to confirm a row was removed, and readable
    // on every table.
    const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}?${byId(id)}&select=id`, { method:"DELETE", headers:sbHeaders({ "Prefer":"return=representation" }) });
    return changedRows(res);
  },
};


/* ══════════════════════════════════════════════
   AUTH HELPERS  (Supabase Auth REST API)
══════════════════════════════════════════════ */
export const auth = {
  async signIn(email, password) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": SUPABASE_KEY },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error_description || data.msg || "Login failed");
    return data; // { access_token, user, ... }
  },
  async signOut(token) {
    await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: "POST",
      headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` },
    });
  },
  async getUser(token) {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return res.json();
  },
};


export function getSession() {
  try { return JSON.parse(localStorage.getItem("pw_session") || "null"); } catch { return null; }
}

export function saveSession(s) { localStorage.setItem("pw_session", JSON.stringify(s)); }

export function clearSession() { localStorage.removeItem("pw_session"); }


// FIX BUG-05: refreshSession no longer calls window.location.reload().
// It saves the new session and dispatches a custom event so App can
// update React state without a full page reload (preserving form state).
export async function refreshSession() {
  const s = getSession();
  if (!s?.refreshToken) { clearSession(); window.location.reload(); return; }
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "Content-Type":"application/json", "apikey": SUPABASE_KEY },
      body: JSON.stringify({ refresh_token: s.refreshToken }),
    });
    if (!res.ok) { clearSession(); window.location.reload(); return; }
    const data = await res.json();
    const expiresAt = Date.now() + ((data.expires_in || 3600) * 1000);
    const newSession = { ...s, token: data.access_token, refreshToken: data.refresh_token, expiresAt };
    saveSession(newSession);
    // Notify React without a page reload
    window.dispatchEvent(new CustomEvent("pw-session-refreshed", { detail: newSession }));
  } catch { clearSession(); window.location.reload(); }
}
