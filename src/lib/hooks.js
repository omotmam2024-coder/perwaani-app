import { useEffect, useRef, useState } from "react";


export function useDebounce(value, delay=350) {
  const [dv, setDv] = useState(value);
  useEffect(() => { const t=setTimeout(()=>setDv(value),delay); return ()=>clearTimeout(t); }, [value,delay]);
  return dv;
}


// RESPONSIVE FIX 1: reactive mobile detection — re-renders on resize
export function useIsMobile(breakpoint=768) {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= breakpoint);
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth <= breakpoint);
    window.addEventListener("resize", handler, { passive: true });
    return () => window.removeEventListener("resize", handler);
  }, [breakpoint]);
  return isMobile;
}


// ── THEME HOOK ────────────────────────────────────────────────────────────────
// Light is the designed default; the choice is kept in localStorage and applied
// as data-theme on <html> so the CSS variables in styles.css switch.
export function useTheme() {
  const [theme, setTheme] = useState(() => {
    const saved = localStorage.getItem("pw_theme");
    return saved === "dark" ? "dark" : "light";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("pw_theme", theme);
  }, [theme]);

  const toggle = () => setTheme(t => t === "dark" ? "light" : "dark");
  return [theme, toggle];
}


/* ══════════════════════════════════════════════
   DIALOG BEHAVIOUR — Esc closes, focus moves in and is kept inside,
   page behind does not scroll, focus returns to the opener on close.
══════════════════════════════════════════════ */
export const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function useDialog(onClose, initialSelector) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement;
    const node = ref.current;
    const first = (initialSelector && node?.querySelector(initialSelector)) || node?.querySelector(FOCUSABLE);
    first?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = e => {
      if (e.key === "Escape") { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== "Tab" || !node) return;
      const items = [...node.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const [a, z] = [items[0], items[items.length - 1]];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      if (opener && opener.focus && document.contains(opener)) opener.focus();
    };
  }, [initialSelector]);
  return ref;
}
