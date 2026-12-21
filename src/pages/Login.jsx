import { useState } from "react";
import { Field, Icon, ctl } from "../components/ui";
import { useTheme } from "../lib/hooks";
import { SUPABASE_KEY, SUPABASE_URL, auth, saveSession } from "../lib/supabase";
import { COMPANY_ADDRESS } from "../print/print";


/* ══════════════════════════════════════════════
   LOGIN SCREEN
══════════════════════════════════════════════ */
export function LoginScreen({ onLogin }) {
  const [email, setEmail]       = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState("");
  const [showPw, setShowPw]     = useState(false);
  const [theme, toggleTheme]    = useTheme();

  const submit = async (e) => {
    e && e.preventDefault();
    if (!email.trim()) { setError("Enter your email address."); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError("That email address doesn't look right. Check it and try again."); return; }
    if (!password) { setError("Enter your password."); return; }
    setLoading(true); setError("");
    try {
      const session = await auth.signIn(email.trim(), password);
      let role = "viewer", fullName = session.user.email;
      try {
        const res = await fetch(
          `${SUPABASE_URL}/rest/v1/app_users?auth_id=eq.${session.user.id}&select=role,full_name`,
          { headers: { "apikey": SUPABASE_KEY, "Authorization": `Bearer ${session.access_token}` } }
        );
        const users = await res.json();
        if (Array.isArray(users) && users.length > 0) {
          role     = users[0].role     || "viewer";
          fullName = users[0].full_name || session.user.email;
        }
      } catch (_) { /* keep defaults */ }
      const expiresAt = Date.now() + ((session.expires_in || 3600) * 1000);
      const s = { token: session.access_token, refreshToken: session.refresh_token, userId: session.user.id, email: session.user.email, fullName, role, expiresAt };
      saveSession(s);
      onLogin(s);
    } catch (err) {
      setError(err.message);
    }
    setLoading(false);
  };

  return (
    <main className="login">
      <section className="login-brand" aria-label="Perwaani">
        <div>
          <img className="login-logo" src={`${import.meta.env.BASE_URL}logo.png`} alt="Perwaani GTI logo"/>
          <div className="login-company">PERWAANI</div>
          <div className="login-company-sub">General Trading &amp; Investment Co. Ltd</div>
        </div>
        <ul className="login-services">
          <li><Icon name="cargo" size={20}/><div><b>Cargo receiving</b><span>Consignments, senders, receivers and balances</span></div></li>
          <li><Icon name="ticket" size={20}/><div><b>Travel tickets</b><span>Issue and print passenger tickets</span></div></li>
          <li><Icon name="booking" size={20}/><div><b>Flight bookings</b><span>Fares, taxes and seat classes</span></div></li>
        </ul>
        <div className="login-address">{COMPANY_ADDRESS}</div>
      </section>

      <section className="login-form-wrap">
        <button type="button" className="theme-switch login-theme" onClick={toggleTheme} aria-label={theme==="dark"?"Switch to light mode":"Switch to dark mode"}>
          <Icon name={theme==="dark"?"sun":"moon"} size={16}/>
        </button>
        <form className="login-form" onSubmit={submit} noValidate>
          <h1>Sign in</h1>
          <p className="lead">Use the account your administrator set up for you.</p>
          {error && <div className="login-error" role="alert">{error}</div>}
          <Field id="login-email" label="Email address">
            <input {...ctl("login-email")} type="email" autoComplete="username" placeholder="you@example.com" value={email} autoFocus onChange={e=>setEmail(e.target.value)}/>
          </Field>
          <Field id="login-pw" label="Password">
            <div className="pw-wrap">
              <input {...ctl("login-pw")} type={showPw?"text":"password"} autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/>
              <button type="button" className="pw-toggle" onClick={()=>setShowPw(p=>!p)} aria-pressed={showPw} aria-controls="login-pw">{showPw?"Hide":"Show"}</button>
            </div>
          </Field>
          <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
            {loading && <span className="spinner" aria-hidden="true"/>}
            {loading ? "Signing in…" : "Sign in"}
          </button>
          <p className="login-help">No account yet? Ask your administrator to add you.</p>
        </form>
      </section>
    </main>
  );
}
