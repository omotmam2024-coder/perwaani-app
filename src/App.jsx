import { useCallback, useEffect, useMemo, useState } from "react";
import { GlobalSearch } from "./components/GlobalSearch";
import { Icon, Toast } from "./components/ui";
import { useIsMobile, useTheme } from "./lib/hooks";
import { loadMotion } from "./lib/motion";
import { fromDB, ownMoney } from "./lib/records";
import { auth, clearSession, getSession, refreshSession, sb } from "./lib/supabase";
import { TRANSFER_COLUMNS, transferFromDB } from "./lib/transfers";
import { Bookings } from "./pages/Bookings";
import { CargoRegister } from "./pages/Cargo";
import { Dashboard } from "./pages/Dashboard";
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
  ]},
  { group:"Finance", items:[
    { id:"invoice", label:"Invoices", icon:"invoice" },
    { id:"reports", label:"Reports", icon:"report" },
  ]},
  { group:"Admin", admin:true, items:[{ id:"users", label:"Users", icon:"users" }] },
];

const TITLES = { dashboard:"Dashboard", cargo:"Cargo", ticketing:"Tickets", bookings:"Bookings", flights:"Flights", transfers:"Transfers", invoice:"Invoices", reports:"Reports", users:"Users" };


export default function App() {
  const [session, setSession] = useState(()=>getSession());
  const [page,setPage]        = useState("dashboard");
  const isMobile              = useIsMobile(768);
  const [theme, toggleTheme]  = useTheme();
  const [sideExpanded, setSideExpanded]     = useState(()=>window.innerWidth>1280); // tablets start with the narrow menu so tables get the room
  const [mobileSideOpen, setMobileSideOpen] = useState(false);
  const [cargo,setCargo]      = useState([]);
  const [tickets,setTickets]  = useState([]);
  const [bookings,setBookings]= useState([]);
  const [bookingToOpen,setBookingToOpen]= useState(null);
  // A booking's ticket is left out wherever money or passengers are counted
  const paidTickets = useMemo(()=>ownMoney(tickets),[tickets]);
  const [transfers,setTransfers]= useState([]);
  const [transfersMissing,setTransfersMissing]= useState(false);
  const [flights,setFlights]= useState([]);
  const [flightsMissing,setFlightsMissing]= useState(false);
  const [flightsError,setFlightsError]= useState("");
  const [loading,setLoading]  = useState(true);
  const [dbError,setDbError]  = useState(null);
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
    if (refreshIn <= 0) { refreshSession(); return; }
    const t = setTimeout(() => refreshSession(), refreshIn);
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

  const handleLogin  = (s) => { setSession(s); };
  const handleLogout = async () => {
    if (session?.token) await auth.signOut(session.token).catch(()=>{});
    clearSession(); setSession(null);
  };

  const handleMenuToggle = () => isMobile ? setMobileSideOpen(p => !p) : setSideExpanded(p => !p);
  useEffect(() => { if (!isMobile) setMobileSideOpen(false); }, [isMobile]);
  useEffect(() => {
    if (!mobileSideOpen) return;
    const onKey = e => e.key === "Escape" && setMobileSideOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mobileSideOpen]);

  // Session-scoped data load. Keyed on the user, not the whole session object,
  // so a silent token refresh doesn't reload every table.
  const userId = session?.userId;
  useEffect(()=>{
    if (!userId) return;
    loadMotion();
    setLoading(true); setDbError(null);
    Promise.all([
      sb.select("cargo").then(r=>r.map(fromDB.cargo)),
      sb.select("tickets").then(r=>r.map(fromDB.tickets)),
      sb.select("bookings").then(r=>r.map(fromDB.bookings)),
      // Transfers are loaded on their own: until supabase/transfers.sql has been
      // run the table doesn't exist, and that mustn't stop the rest of the app.
      sb.select("transfers","",TRANSFER_COLUMNS).then(r=>({ rows:r.map(transferFromDB) }), e=>({ error:e })),
      // Flights are loaded on their own too (supabase/flights.sql).
      sb.select("flights").then(r=>({ rows:r.map(flightFromDB) }), e=>({ error:e })),
    ]).then(([c,t,b,tr,fl])=>{
      setCargo(c);setTickets(t);setBookings(b);
      if (tr.rows) { setTransfers(tr.rows); setTransfersMissing(false); }
      else if (/PGRST205|42P01|does not exist|Could not find the table/.test(tr.error.message)) setTransfersMissing(true);
      else throw tr.error;
      if (fl.rows) { setFlights(fl.rows); setFlightsMissing(false); setFlightsError(""); }
      else if (/PGRST205|42P01|does not exist|Could not find the table/.test(fl.error.message)) setFlightsMissing(true);
      else setFlightsError(fl.error.message);
      setLoading(false);
    })
    .catch(e=>{setDbError(e.message);setLoading(false);});
  },[userId]);

  useEffect(() => { document.title = session ? `${TITLES[page] || "Perwaani"} | Perwaani` : "Sign in | Perwaani"; }, [page, session]);

  if (!session) return <LoginScreen onLogin={handleLogin}/>;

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
            <span className={`status-dot${dbError?" error":""}`} title={dbError?"Can't reach the database":"Connected to the database"}>
              <span>{dbError ? "Offline" : "Live"}</span>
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
              {page==="dashboard" && <Dashboard cargo={cargo} tickets={paidTickets} bookings={bookings} transfers={transfers} flights={flights} transfersMissing={transfersMissing} onNavigate={navigate} userName={session.fullName}/>}
              {page==="cargo"     && <CargoRegister data={cargo}    setData={setCargo}    toast={showToast} can={can}/>}
              {page==="ticketing" && <Ticketing     data={tickets}  setData={setTickets} bookings={bookings} onEditBooking={editBooking} onNavigate={navigate} toast={showToast} can={can}/>}
              {page==="bookings"  && <Bookings      data={bookings} setData={setBookings} tickets={tickets} setTickets={setTickets} openId={bookingToOpen} toast={showToast} can={can}/>}
              {page==="flights"   && <Flights flights={flights} cargo={cargo} tickets={paidTickets} bookings={bookings} setFlights={setFlights} setCargo={setCargo} setTickets={setTickets} setBookings={setBookings} toast={showToast} can={can} missing={flightsMissing} loadError={flightsError} userName={session.fullName}/>}
              {page==="transfers" && <Transfers     data={transfers} setData={setTransfers} toast={showToast} can={can} missing={transfersMissing}/>}
              {page==="invoice"   && <Invoice cargo={cargo} tickets={paidTickets} bookings={bookings} toast={showToast} can={can}/>}
              {page==="reports"   && <Reports cargo={cargo} tickets={paidTickets} bookings={bookings} transfers={transfers} transfersMissing={transfersMissing} flights={flights} flightsMissing={flightsMissing} flightsError={flightsError} userName={session.fullName}/>}
              {page==="users"     && isAdmin && <UserManagement session={session} toast={showToast}/>}
            </>
          )}
        </main>
      </div>
      {toast && <Toast key={toast.key} msg={toast.msg} type={toast.type} onClose={closeToast}/>}
    </div>
  );
}
