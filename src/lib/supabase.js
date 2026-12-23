export const SUPABASE_URL = "https://gyxyivbxrheyoisermei.supabase.co";

export const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd5eHlpdmJ4cmhleW9pc2VybWVpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAwNTgxNzcsImV4cCI6MjA5NTYzNDE3N30.Tb_ExY6Uua2oVXwE_tl2GpI9phu1nS9RiZlYKOd5n1g";


// Every database request is made as the signed-in user, never with the anon key
// alone, so the database's row-level security can enforce each user's role.
// (The anon key is public: it ships inside this bundle.)
export const NOT_ALLOWED = "Your account isn't allowed to do this. Ask an administrator to check your role.";

export const NOT_CHANGED = "Nothing was changed. Your role may not allow it, or the record was already removed. Reload the page to see the latest records.";


// Another save got there first, or this one did and its reply was lost.
export const CHANGED_SINCE = "This record has changed since you opened it. Someone else may have edited it, or your last try did go through. Close this form and check the record before editing again.";

export const NO_REPLY = "No reply from the database. Check the internet connection, then try again.";


// Tells the app its lists are out of date, so it reloads them now
export const listsAreStale = () => window.dispatchEvent(new Event("pw-stale"));

export class SessionExpired extends Error {}

// A phone line at the counter can drop without the browser noticing, so no
// request may wait forever.
export const TIMEOUT_MS = 30000;
export async function timedFetch(url, options) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try { return await fetch(url, { ...options, signal: stop.signal }); }
  catch { throw new Error(NO_REPLY); }
  finally { clearTimeout(timer); }
}

function signedOut(why) {
  clearSession();
  window.location.reload();
  return new SessionExpired(why);
}

// The signed-in user's token, renewed first if it has run out.
async function freshToken() {
  let s = getSession();
  if (!s?.token) throw signedOut("Signed out");
  if (s.expiresAt && s.expiresAt - Date.now() < 30000) {
    const renewed = await refreshSession();
    if (renewed) s = renewed;
    else if (s.expiresAt <= Date.now()) throw new Error(NO_REPLY);
  }
  return s.token;
}

// Every request made as the signed-in user goes through here. If the database
// says the token has expired it hasn't acted on the request, so it's safe to
// renew and send it once more.
export async function request(path, { headers, ...options } = {}) {
  const send = token => timedFetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}`, ...headers },
  });
  const token = await freshToken();
  const res = await send(token);
  if (res.status !== 401) return res;
  const text = await res.clone().text();
  if (!/JWT expired|PGRST303/.test(text)) return res;
  const renewed = await refreshSession(token);
  if (!renewed) throw new Error(NO_REPLY);
  return send(renewed.token);
}

// Turn a failed response into a readable error.
export async function sbFail(res) {
  const text = await res.text();
  if (res.status === 401 || res.status === 403 || text.includes("42501") || text.includes("row-level security")) throw new Error(NOT_ALLOWED);
  // PostgREST replies with JSON ({ code, message, details }); show the message, not the raw reply
  let message = text, code;
  try { const body = JSON.parse(text); code = body.code; message = [body.message, body.details].filter(Boolean).join(" ") || text; } catch { /* not JSON */ }
  if (/_amounts_check/.test(message)) message = "The amounts don't add up: nothing can be negative, and the amount paid can't be more than the amount due.";
  if (/invoices_(cargo|booking|ticket)_fkey/.test(message)) message = "it has an invoice, so it has to be kept. A booking can be cancelled instead, and a mistake in a record can be corrected by editing it.";
  throw Object.assign(new Error(message), { code });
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


const rest = path => `/rest/v1/${path}`;
async function read(path, headers) {
  const res = await request(rest(path), { headers });
  if (!res.ok) await sbFail(res);
  return res.json();
}

export const sb = {
  // columns: which columns to read (default all). A table may hide some, as
  // transfers hides the pickup code.
  async select(table, columns = "") {
    // id breaks ties between rows saved in the same instant, so pages never overlap or skip
    const path = `${table}?order=created_at.desc,id.desc${columns ? `&select=${columns}` : ""}`;
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const page = await read(path, { "Range-Unit":"items", "Range":`${from}-${from + PAGE_SIZE - 1}` });
      rows.push(...page);
      if (page.length < PAGE_SIZE) return rows;
    }
  },
  // Any other read, as a PostgREST query: "change_log?order=id.desc&limit=50"
  query: path => read(path),
  // Rows where one column equals a value.
  selectWhere: (table, col, value, columns = "") => read(`${table}?${col}=eq.${encodeURIComponent(value)}${columns ? `&select=${columns}` : ""}`),
  async insert(table, row, columns = "") {
    const res = await request(rest(`${table}${columns ? `?select=${columns}` : ""}`), { method:"POST", headers:{ "Prefer":"return=representation" }, body:JSON.stringify(row) });
    if (!res.ok) await sbFail(res);
    return res.json();
  },
  // unchangedSince: the record's updated_at when the form was opened. If it has
  // moved on, nothing is written and the save is refused.
  async update(table, id, row, columns = "", unchangedSince = null) {
    const res = await request(rest(`${table}?${byId(id)}${unchangedSince ? `&updated_at=eq.${encodeURIComponent(unchangedSince)}` : ""}${columns ? `&select=${columns}` : ""}`), { method:"PATCH", headers:{ "Prefer":"return=representation" }, body:JSON.stringify(row) });
    if (!res.ok) await sbFail(res);
    const rows = await res.json();
    if (rows.length) return rows;
    if (unchangedSince) {
      const [now] = await sb.selectWhere(table, "id", id, "updated_at");
      if (now && now.updated_at !== unchangedSince) { listsAreStale(); throw new Error(CHANGED_SINCE); }
    }
    throw new Error(NOT_CHANGED);
  },
  // Call a database function (POST /rpc/<fn>) as the signed-in user.
  async rpc(fn, args) {
    const res = await request(rest(`rpc/${fn}`), { method:"POST", body:JSON.stringify(args) });
    if (!res.ok) await sbFail(res);
    // A function that returns void answers 204 with no body.
    const t = await res.text();
    return t ? JSON.parse(t) : null;
  },
  async remove(table, id) {
    // Only the id comes back: enough to confirm a row was removed, and readable
    // on every table.
    return changedRows(await request(rest(`${table}?${byId(id)}&select=id`), { method:"DELETE", headers:{ "Prefer":"return=representation" } }));
  },
};


/* ══════════════════════════════════════════════
   AUTH HELPERS  (Supabase Auth REST API)
══════════════════════════════════════════════ */
export const auth = {
  async signIn(email, password) {
    const res = await timedFetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": SUPABASE_KEY },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error_description || data.msg || "Couldn't sign in. Try again in a moment.");
    return data; // { access_token, user, ... }
  },
  // Ends this device's session on the server, so its tokens stop working. An
  // expired token can't do that, so it is renewed first.
  async signOut({ token, refreshToken, expiresAt }) {
    const headers = { "Content-Type": "application/json", "apikey": SUPABASE_KEY };
    if (refreshToken && expiresAt - Date.now() < 30000) {
      const res = await timedFetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers, body: JSON.stringify({ refresh_token: refreshToken }) });
      if (!res.ok) return;   // already ended
      token = (await res.json()).access_token;
    }
    await timedFetch(`${SUPABASE_URL}/auth/v1/logout?scope=local`, { method: "POST", headers: { ...headers, "Authorization": `Bearer ${token}` } });
  },
  // The user's name and role. Null when the account has no profile.
  async profile(userId, token) {
    const res = await timedFetch(`${SUPABASE_URL}/rest/v1/app_users?auth_id=eq.${encodeURIComponent(userId)}&select=role,full_name`, {
      headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${token}` },
    });
    if (!res.ok) throw new Error("Couldn't load your account. Try again in a moment.");
    return (await res.json())[0] || null;
  },
  async changePassword(email, current, next) {
    // Signing in again proves it's really them, not someone at an unlocked computer
    await auth.signIn(email, current).catch(e => {
      throw /credentials/i.test(e.message) ? new Error("Your current password isn't right.") : e;
    });
    const res = await request("/auth/v1/user", { method: "PUT", body: JSON.stringify({ password: next }) });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.msg || data.message || data.error_description || "Couldn't change the password. Try again.");
    }
  },
};


export function getSession() {
  try { return JSON.parse(localStorage.getItem("pw_session") || "null"); } catch { return null; }
}

export function saveSession(s) { localStorage.setItem("pw_session", JSON.stringify(s)); }

export function clearSession() { localStorage.removeItem("pw_session"); }


// Renew the session. Returns the new session, or null when Supabase can't be
// reached: the user stays signed in and the next request tries again. Only when
// Supabase itself refuses the renewal are they sent back to sign-in.
// staleToken: a token already refused, so it isn't handed back.
let renewing = null;
export function refreshSession(staleToken) {
  renewing ||= renew(staleToken).finally(() => { renewing = null; });
  return renewing;
}

function adopt(s) {
  // Notify React without a page reload, so an open form keeps its contents
  window.dispatchEvent(new CustomEvent("pw-session-refreshed", { detail: s }));
  return s;
}

async function renew(staleToken) {
  const s = getSession();
  if (!s?.refreshToken) throw signedOut("Signed out");
  // Another tab may have renewed it already
  if (s.expiresAt - Date.now() > 6 * 60 * 1000 && s.token !== staleToken) return adopt(s);
  let res;
  try {
    res = await timedFetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { "Content-Type":"application/json", "apikey": SUPABASE_KEY },
      body: JSON.stringify({ refresh_token: s.refreshToken }),
    });
  } catch { return null; }
  if (!res.ok) {
    if (![400, 401, 403].includes(res.status)) return null;
    const latest = getSession();
    if (latest?.refreshToken && latest.refreshToken !== s.refreshToken) return adopt(latest);
    throw signedOut("Session expired");
  }
  const data = await res.json().catch(() => null);
  if (!data?.access_token) return null;
  const next = { ...s, token: data.access_token, refreshToken: data.refresh_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000 };
  saveSession(next);
  return adopt(next);
}
