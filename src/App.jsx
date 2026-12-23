import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { GlobalSearch } from "./components/GlobalSearch";
import { PasswordDialog } from "./components/PasswordDialog";
import { ConfirmModal, Icon, Toast } from "./components/ui";
import { customersOf } from "./lib/customers";
import { useIsMobile, useTheme } from "./lib/hooks";
import { idleTooLong, markActive, useIdle } from "./lib/idle";
import { loadMotion } from "./lib/motion";
import { counted, fromDB, ownMoney } from "./lib/records";
import { auth, clearSession, getSession, refreshSession, saveSession, sb } from "./lib/supabase";
import { TRANSFER_COLUMNS, transferFromDB } from "./lib/transfers";
import { Bookings } from "./pages/Bookings";
import { CargoRegister } from "./pages/Cargo";
import { Customers } from "./pages/Customers";
import { Dashboard } from "./pages/Dashboard";
import { History } from "./pages/History";
import { Invoice } from "./pages/Invoices";
import { LoginScreen } from "./pages/Login";
import { Reports } from "./pages/Reports";
import { Ticketing } from "./pages/Tickets";
import { Transfers } from "./pages/Transfers";
import { Flights } from "./pages/Flights";
import { flightFromDB } from "./lib/flights";
import { UserManagement, roleLabel } from "./pages/Users";


/* ══════════════════════════════════════════════
   APP SHELL
══════════════════════════════════════════════ */
const NAV = [
  { group:"", items:[{ id:"dashboard", label:"Dashboard", icon:"dashboard" }] },
  { group:"Registers", items:[
    { id:"cargo", label:"Cargo", icon:"cargo" },
    { id:"ticketing", label:"Tickets", icon:"ticket" },
    { id:"bookings", label:"Bookings", icon:"booking" },
    { id:"flights", label:"Flights", icon:"plane" },
    { id:"transfers", label:"Transfers", icon:"transfer" },
    { id:"customers", label:"Customers", icon:"users" },
  ]},
  { group:"Finance", items:[
    { id:"invoice", label:"Invoices", icon:"invoice" },
    { id:"reports", label:"Reports", icon:"report" },
  ]},
  { group:"Admin", admin:true, items:[{ id:"users", label:"Users", icon:"users" }, { id:"history", label:"History", icon:"history" }] },
];

const TITLES = { dashboard:"Dashboard", cargo:"Cargo", ticketing:"Tickets", bookings:"Bookings", flights:"Flights", transfers:"Transfers", customers:"Customers", invoice:"Invoices", reports:"Reports", users:"Users", history:"History" };

const REFRESH_EVERY = 5 * 60 * 1000;   // while the page is in view
const REFRESH_AFTER = 60 * 1000;       // on coming back to it


// The saved sign-in, unless the app has been left unused for too long
function openSession() {
  const session = getSession();
  if (!session || !idleTooLong()) return { session, idle: false };
  clearSession();
  auth.signOut(session).catch(()=>{});
  return { session: null, idle: true };
}

export default function App() {
  const [opened] = useState(openSession);
  const [session, setSession] = useState(opened.session);
  const [idleOut, setIdleOut] = useState(opened.idle);   // signed out for not using it
  const [wanted,setPage]        = useState("dashboard");
  const isMobile              = useIsMobile(768);
  const [theme, toggleTheme]  = useTheme();
  const [sideExpanded, setSideExpanded]     = useState(()=>window.innerWidth>1280); // tablets start with the narrow menu so tables get the room
  const [mobileSideOpen, setMobileSideOpen] = useState(false);
  const [cargo,setCargo]      = useState([]);
  const [tickets,setTickets]  = useState([]);
  const [bookings,setBookings]= useState([]);
  const [bookingToOpen,setBookingToOpen]= useState(null);
  const [changingPassword,setChangingPassword]= useState(false);
  // Wherever money or passengers are counted, a booking's own ticket is left
  // out (it repeats the booking), and so is anything cancelled.
  const paidTickets = useMemo(()=>ownMoney(tickets),[tickets]);
  const countedTickets = useMemo(()=>counted(paidTickets),[paidTickets]);
  const countedBookings = useMemo(()=>counted(bookings),[bookings]);
  const [transfers,setTransfers]= useState([]);
  const [transfersMissing,setTransfersMissing]= useState(false);
  const [knownCustomers,setKnownCustomers]= useState({});   // id: name
  // Suggested in the forms, so the same person is spelled the same way
  const customerNames = useMemo(()=>[...new Set(customersOf({cargo,tickets,bookings,transfers},knownCustomers).map(c=>c.name))],[cargo,tickets,bookings,transfers,knownCustomers]);
  const customerMerged = (keep,gone) => [setCargo,setTickets,setBookings,setTransfers].forEach(set=>local(set)(list=>list.map(r=>r.customerId===gone?{...r,customerId:keep}:r)));
  const [flights,setFlights]= useState([]);
  const [flightsMissing,setFlightsMissing]= useState(false);
  const [flightsError,setFlightsError]= useState("");
  const [loading,setLoading]  = useState(true);
  const [dbError,setDbError]  = useState(null);
  const [offline,setOffline]  = useState(false);
  const [toast,setToast]      = useState(null);
  const showToast = useCallback((msg,type="success")=>setToast({msg,type,key:Date.now()}),[]);
  const closeToast = useCallback(()=>setToast(null),[]);

  // Silent token refresh updates state without reloading the page
  useEffect(() => {
    const handler = (e) => setSession(e.detail);
    window.addEventListener("pw-session-refreshed", handler);
    return () => window.removeEventListener("pw-session-refreshed", handler);
  }, []);

  // Refresh the token 5 minutes before it expires
  useEffect(() => {
    if (!session?.expiresAt) return;
    const refreshIn = session.expiresAt - Date.now() - 5 * 60 * 1000;
    let t;
    // Can't reach Supabase? Stay signed in and try again shortly.
    const renew = () => refreshSession().then(s => { if (!s) t = setTimeout(renew, 30000); }, () => { /* signed out */ });
    t = setTimeout(renew, Math.max(0, refreshIn));
    return () => clearTimeout(t);
  }, [session]);

  // Note: this only hides controls. The database must enforce the same rules (see AUDIT.md).
  const can = (action) => {
    const r = session?.role;
    if (r==="admin")   return true;
    if (r==="manager") return action!=="delete" && action!=="manage_users";
    if (r==="staff")   return action==="view" || action==="create" || action==="payout";
    return action==="view";
  };

  const handleLogin  = (s) => { markActive(); setIdleOut(false); setSession(s); };
  const handleLogout = async (idle) => {
    setIdleOut(idle === true);
    // Signed out here at once, even with no connection
    const last = getSession() || session;
    clearSession(); setSession(null);
    if (last) await auth.signOut(last).catch(()=>{});
  };
  const idle = useIdle(!!session, () => handleLogout(true));

  const handleMenuToggle = () => isMobile ? setMobileSideOpen(p => !p) : setSideExpanded(p => !p);
  useEffect(() => { if (!isMobile) setMobileSideOpen(false); }, [isMobile]);
  useEffect(() => {
    if (!mobileSideOpen) return;
    const onKey = e => e.key === "Escape" && setMobileSideOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileSideOpen]);

  // Records are loaded once per signed-in user (keyed on the user, so a silent
  // token renewal doesn't reload them), then kept up to date quietly.
  const userId = session?.userId;

  // Signing out in one tab signs out the others. If someone else signed in
  // there, start afresh as them.
  useEffect(() => {
    const onStorage = e => {
      if (e.key !== "pw_session" && e.key !== null) return;
      const now = getSession();
      if (!now) { setIdleOut(idleTooLong()); setSession(null); }
      else if (now.userId !== userId) window.location.reload();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  const edits = useRef(0), loadedAt = useRef(0);
  // Pages change the lists through these, so a refresh that was already on its
  // way when something was saved here can tell it's out of date.
  const local = set => v => { edits.current++; set(v); };

  const fetchAll = useCallback(async () => {
    const [c,t,b,tr,fl,cu] = await Promise.all([
      sb.select("cargo").then(r=>r.map(fromDB.cargo)),
      sb.select("tickets").then(r=>r.map(fromDB.tickets)),
      sb.select("bookings").then(r=>r.map(fromDB.bookings)),
      // Transfers are loaded on their own: until supabase/transfers.sql has been
      // run the table doesn't exist, and that mustn't stop the rest of the app.
      sb.select("transfers",TRANSFER_COLUMNS).then(r=>({ rows:r.map(transferFromDB) }), e=>({ error:e })),
      // Flights are loaded on their own too (supabase/flights.sql).
      sb.select("flights").then(r=>({ rows:r.map(flightFromDB) }), e=>({ error:e })),
      // Only for the name a customer goes by; without it the latest spelling is shown.
      sb.select("customers","id,name").then(r=>Object.fromEntries(r.map(x=>[x.id,x.name])), ()=>({})),
    ]);
    const missing = e => /PGRST205|42P01|does not exist|Could not find the table/.test(e.message);
    if (tr.error && !missing(tr.error)) throw tr.error;
    return () => {
      setCargo(c); setTickets(t); setBookings(b); setKnownCustomers(cu);
      if (tr.rows) { setTransfers(tr.rows); setTransfersMissing(false); } else setTransfersMissing(true);
      if (fl.rows) { setFlights(fl.rows); setFlightsMissing(false); setFlightsError(""); }
      else if (missing(fl.error)) setFlightsMissing(true);
      else setFlightsError(fl.error.message);
      loadedAt.current = Date.now();
    };
  }, []);

  useEffect(()=>{
    if (!userId) return undefined;
    let live = true;
    loadMotion();
    setLoading(true); setDbError(null); setOffline(false);
    fetchAll().then(show => { if (live) { show(); setLoading(false); } })
      .catch(e => { if (live) { setDbError(e.message); setLoading(false); } });
    return () => { live = false; };
  },[userId, fetchAll]);

  // Quiet refresh: other people's changes appear without a reload. Open forms
  // keep what's typed in them, and a failure leaves the lists as they are.
  useEffect(()=>{
    if (!userId || loading || dbError) return undefined;
    let live = true, busy = false;
    const refresh = async () => {
      if (busy || document.hidden) return;
      busy = true;
      const before = edits.current;
      try {
        const show = await fetchAll();
        if (live) { setOffline(false); if (edits.current === before) show(); }
      } catch { if (live) setOffline(true); }
      busy = false;
    };
    const back = () => { if (Date.now() - loadedAt.current > REFRESH_AFTER) refresh(); };
    const every = setInterval(refresh, REFRESH_EVERY);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    window.addEventListener("online", refresh);
    window.addEventListener("pw-stale", refresh);
    return () => { live = false; clearInterval(every); document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); window.removeEventListener("online", refresh); window.removeEventListener("pw-stale", refresh); };
  },[userId, loading, dbError, fetchAll]);

  // The role can change while someone stays signed in. Only the screen follows
  // it: the database checks the current role on every request anyway.
  useEffect(()=>{
    if (!userId) return undefined;
    let live = true;
    sb.selectWhere("app_users","auth_id",userId,"role,full_name").then(([me])=>{
      const s = getSession();
      if (!live || !s) return;
      if (!me) { clearSession(); setSession(null); return; }   // the account was removed
      if (me.role !== s.role || (me.full_name && me.full_name !== s.fullName)) {
        const next = { ...s, role:me.role, fullName:me.full_name || s.fullName };
        saveSession(next); setSession(next);
      }
    }, () => { /* keep the role from sign-in */ });
    return () => { live = false; };
  },[userId]);

  // Someone who isn't an admin can't be left on an admin page
  const page = session?.role !== "admin" && (wanted === "users" || wanted === "history") ? "dashboard" : wanted;
  useEffect(() => { document.title = session ? `${TITLES[page] || "Perwaani"} | Perwaani` : "Sign in | Perwaani"; }, [page, session]);

  if (!session) return <LoginScreen onLogin={handleLogin} idleOut={idleOut}/>;

  const isAdmin = session.role==="admin";
  const navigate = id => { setBookingToOpen(null); setPage(id); if (isMobile) setMobileSideOpen(false); };
  const editBooking = id => { navigate("bookings"); setBookingToOpen(id); };
  const railClass = ["rail", isMobile ? (mobileSideOpen ? "open" : "") : (sideExpanded ? "" : "collapsed")].filter(Boolean).join(" ");
  const railHidden = isMobile && !mobileSideOpen;
  const displayName = session.fullName || session.email || "User";

  return (
    <div className="app">
      <div className={`rail-scrim${mobileSideOpen?" visible":""}`} onClick={()=>setMobileSideOpen(false)} aria-hidden="true"/>
      <aside className={railClass} id="main-nav" inert={railHidden ? true : undefined} aria-label="Main navigation">
        <div className="rail-brand">
          <img className="rail-logo" src={`${import.meta.env.BASE_URL}logo.png`} alt="Perwaani"/>
          <div className="rail-text"><div className="rail-name">PERWAANI</div><div className="rail-sub">Cargo and travel</div></div>
        </div>
        <nav className="rail-nav">
          {NAV.filter(g => !g.admin || isAdmin).map(g => (
            <div key={g.group||"home"} style={{display:"contents"}}>
              {g.group && <div className="rail-group">{g.group}</div>}
              {g.items.map(n => (
                <button type="button" key={n.id} className="rail-item" data-label={n.label}
                  aria-current={page===n.id ? "page" : undefined}
                  aria-label={!isMobile && !sideExpanded ? n.label : undefined}
                  onClick={()=>navigate(n.id)}>
                  <Icon name={n.icon} size={18}/><span className="rail-label">{n.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="rail-foot">
          <div className="rail-user" title={displayName}>
            <div className="avatar" aria-hidden="true">{displayName[0].toUpperCase()}</div>
            <div className="rail-text" style={{minWidth:0}}>
              <div className="rail-user-name">{displayName}</div>
              <div className="rail-user-role">{roleLabel(session.role)}</div>
            </div>
          </div>
          <button type="button" className="rail-signout" onClick={()=>setChangingPassword(true)} aria-label="Change password"><Icon name="key" size={16}/><span className="rail-label">Change password</span></button>
          <button type="button" className="rail-signout" onClick={handleLogout} aria-label="Sign out"><Icon name="logout" size={16}/><span className="rail-label">Sign out</span></button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
            <button type="button" className="icon-btn" onClick={handleMenuToggle}
              aria-label={isMobile ? "Open menu" : (sideExpanded ? "Collapse menu" : "Expand menu")}
              aria-controls="main-nav" aria-expanded={isMobile ? mobileSideOpen : sideExpanded}>
              <Icon name="menu" size={20}/>
            </button>
          <div className="topbar-search"><GlobalSearch onNavigate={navigate}/></div>
          <div className="topbar-tools">
            <span className={`status-dot${dbError||offline?" error":""}`} title={dbError||offline?"Can't reach the database":"Connected to the database"}>
              <span>{dbError||offline ? "Offline" : "Live"}</span>
            </span>
            {page!=="dashboard" && <span className="topbar-date">{new Date().toLocaleDateString("en-GB",{weekday:"short",day:"numeric",month:"short",year:"numeric"})}</span>}
            <button type="button" className="theme-switch" onClick={toggleTheme} aria-label={theme==="dark"?"Switch to light mode":"Switch to dark mode"} title={theme==="dark"?"Light mode":"Dark mode"}>
              <Icon name={theme==="dark"?"sun":"moon"} size={16}/>
            </button>
          </div>
        </header>

        <main className="content">
          {loading ? (
            <div className="loading" role="status"><span className="spinner" aria-hidden="true"/><span>Loading records…</span></div>
          ) : dbError ? (
            <div className="panel error-panel" role="alert">
              <h2>Couldn't load your records</h2>
              <p className="muted">Check the internet connection, then reload the page. If it keeps happening, send this message to your administrator:</p>
              <code>{dbError}</code>
              <button type="button" className="btn btn-primary" style={{marginTop:16}} onClick={()=>window.location.reload()}>Reload</button>
            </div>
          ) : (
            <>
              <ErrorBoundary key={page}>
              {page==="dashboard" && <Dashboard cargo={cargo} tickets={countedTickets} bookings={countedBookings} transfers={transfers} flights={flights} transfersMissing={transfersMissing} onNavigate={navigate} userName={session.fullName}/>}
              {page==="cargo"     && <CargoRegister data={cargo}    setData={local(setCargo)}    toast={showToast} can={can}/>}
              {page==="ticketing" && <Ticketing     data={tickets}  setData={local(setTickets)} bookings={bookings} onEditBooking={editBooking} onNavigate={navigate} toast={showToast} can={can}/>}
              {page==="bookings"  && <Bookings      data={bookings} setData={local(setBookings)} tickets={tickets} setTickets={local(setTickets)} openId={bookingToOpen} toast={showToast} can={can}/>}
              {page==="flights"   && <Flights flights={flights} cargo={cargo} tickets={countedTickets} bookings={countedBookings} setFlights={local(setFlights)} setCargo={local(setCargo)} setTickets={local(setTickets)} setBookings={local(setBookings)} toast={showToast} can={can} missing={flightsMissing} loadError={flightsError} userName={session.fullName}/>}
              {page==="transfers" && <Transfers     data={transfers} setData={local(setTransfers)} toast={showToast} can={can} missing={transfersMissing}/>}
              {page==="customers" && <Customers cargo={cargo} tickets={tickets} bookings={bookings} transfers={transfers} known={knownCustomers} onMerged={customerMerged} toast={showToast} can={can}/>}
              {page==="invoice"   && <Invoice cargo={cargo} tickets={countedTickets} bookings={countedBookings} toast={showToast} can={can}/>}
              {page==="reports"   && <Reports cargo={cargo} tickets={paidTickets} bookings={bookings} transfers={transfers} transfersMissing={transfersMissing} flights={flights} flightsMissing={flightsMissing} flightsError={flightsError} userName={session.fullName}/>}
              {page==="users"     && isAdmin && <UserManagement session={session} toast={showToast}/>}
              {page==="history"   && isAdmin && <History/>}
              </ErrorBoundary>
            </>
          )}
        </main>
      </div>
      <datalist id="customer-names">{customerNames.map(n=><option key={n} value={n}/>)}</datalist>
      {changingPassword && <PasswordDialog own title="Change your password" onClose={()=>setChangingPassword(false)}
        onSave={async (next,current)=>{ await auth.changePassword(session.email,current,next); setChangingPassword(false); showToast("Password changed","success"); }}/>}
      {idle.warning && <ConfirmModal title="Are you still there?" message="You'll be signed out in about 2 minutes because the app isn't being used. Anything typed but not saved will be lost."
        confirmLabel="Sign out now" cancelLabel="Stay signed in" icon="logout" onConfirm={()=>handleLogout()} onCancel={idle.stay}/>}
      {toast && <Toast key={toast.key} msg={toast.msg} type={toast.type} onClose={closeToast}/>}
    </div>
  );
}
