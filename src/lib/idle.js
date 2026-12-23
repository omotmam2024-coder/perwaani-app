import { useCallback, useEffect, useRef, useState } from "react";

// Signs people out of a computer nobody is using. The time of the last click,
// key press or scroll is shared by every tab and outlives a closed browser.
export const IDLE_LIMIT = 30 * 60 * 1000;
export const IDLE_WARNING = 2 * 60 * 1000;   // the warning shows this long before
const KEY = "pw_active", CHECK_EVERY = 10000;

export const markActive = () => localStorage.setItem(KEY, String(Date.now()));

export function idleFor() {
  const last = Number(localStorage.getItem(KEY));
  // Nothing noted yet, or the computer's clock was put back: start counting now
  if (!last || last > Date.now()) { markActive(); return 0; }
  return Date.now() - last;
}

export const idleTooLong = () => idleFor() >= IDLE_LIMIT;

// While signed in: { warning, stay }. onIdle runs once when the time is up.
export function useIdle(signedIn, onIdle) {
  const [warning, setWarning] = useState(false);
  const latest = useRef({});
  useEffect(() => { latest.current = { onIdle, warning }; });

  const check = useCallback(() => {
    const idle = idleFor();
    setWarning(idle >= IDLE_LIMIT - IDLE_WARNING && idle < IDLE_LIMIT);
    if (idle >= IDLE_LIMIT) latest.current.onIdle();
  }, []);

  const stay = useCallback(() => { if (!idleTooLong()) markActive(); check(); }, [check]);

  useEffect(() => {
    if (!signedIn) return;
    // Once the warning shows, only its own button counts. A computer waking
    // from sleep is checked before the first click counts as activity.
    const seen = () => {
      if (latest.current.warning) return;
      const idle = idleFor();
      if (idle >= IDLE_LIMIT) check();
      else if (idle > CHECK_EVERY) markActive();
    };
    const acts = ["pointerdown", "keydown", "wheel", "touchmove"];
    acts.forEach(e => window.addEventListener(e, seen, { capture: true, passive: true }));
    window.addEventListener("focus", check);
    // Not while the page is closing: the next one says why it signed out
    const shown = () => { if (!document.hidden) check(); };
    document.addEventListener("visibilitychange", shown);
    const timer = setInterval(check, CHECK_EVERY);
    return () => {
      acts.forEach(e => window.removeEventListener(e, seen, { capture: true }));
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", shown);
      clearInterval(timer);
      setWarning(false);
    };
  }, [signedIn, check]);

  return { warning, stay };
}
