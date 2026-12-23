// Small animations, all optional: the app works the same if GSAP hasn't loaded,
// couldn't load, or the device asks for reduced motion.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

let gsap = null;

export const motionAllowed = () =>
  typeof window.matchMedia === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Fetched after sign-in as its own file, so it never slows the first screen.
export function loadMotion() {
  if (gsap || !motionAllowed()) return Promise.resolve();
  return import("gsap").then(m => { gsap = m.gsap; }, () => { /* no animations this time */ });
}

const ready = () => gsap && motionAllowed() && !document.hidden;

// Stretch or squeeze a list of numbers to n entries, keeping its shape
// (a month of days has to turn into six months without a jump).
export function resample(list, n) {
  if (list.length === n) return list.slice();
  if (!list.length || n < 1) return [];
  return Array.from({ length: n }, (_, i) => {
    const at = n === 1 ? list.length - 1 : (i * (list.length - 1)) / (n - 1);
    const lo = Math.floor(at), hi = Math.min(list.length - 1, lo + 1);
    return list[lo] + (list[hi] - list[lo]) * (at - lo);
  });
}

// Glide from the numbers last drawn to the new ones. React always renders the
// final picture; draw(numbers) only repaints the steps in between.
export function useGlide(target, draw) {
  const last = useRef(null);
  const drawRef = useRef(draw);
  const key = target.join(",");
  useLayoutEffect(() => { drawRef.current = draw; });
  useLayoutEffect(() => {
    const to = key === "" ? [] : key.split(",").map(Number);
    const from = last.current;
    last.current = to;
    if (!from || !from.length || !to.length || from.join(",") === key || !ready()) return undefined;
    const start = resample(from, to.length);
    const step = { t: 0 };
    const paint = () => {
      last.current = step.t === 1 ? to : to.map((v, i) => start[i] + (v - start[i]) * step.t);
      drawRef.current(last.current);
    };
    paint();
    const tween = gsap.to(step, { t: 1, duration: 0.45, ease: "power2.out", onUpdate: paint });
    return () => tween.kill();
  }, [key]);
}

const rowOf = id => document.querySelector(`[data-row="${String(id).replace(/["\\]/g, "\\$&")}"]`);

// flash(id): once the list shows the saved record, bring it into view and tint it for a moment.
export function useRowFlash() {
  const [mark, setMark] = useState(null);
  useEffect(() => {
    const row = mark && rowOf(mark.id);
    if (!row) return undefined;
    row.scrollIntoView?.({ block: "nearest" });
    row.classList.add("row-saved");
    const cells = [...row.cells];
    const fade = ready()
      ? gsap.fromTo(cells, { backgroundColor: getComputedStyle(row).getPropertyValue("--row-saved").trim() },
        { backgroundColor: "rgba(255, 217, 0, 0)", duration: 1.4, delay: 0.5, ease: "power1.out", clearProps: "backgroundColor" })
      : null;
    const done = () => { fade?.kill(); cells.forEach(c => { c.style.backgroundColor = ""; }); row.classList.remove("row-saved"); };
    const timer = setTimeout(done, 2000);
    return () => { clearTimeout(timer); done(); };
  }, [mark]);
  return useCallback(id => setMark({ id }), []);
}

// Close a deleted record's row, then resolve so the caller can drop it from the list.
// It always resolves, even if the tab goes to the background halfway.
export function collapseRow(id) {
  const row = ready() ? rowOf(id) : null;
  if (!row) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(resolve, 700);
    const height = row.getBoundingClientRect().height;
    row.style.pointerEvents = "none";
    gsap.timeline({ onComplete: () => { clearTimeout(timer); resolve(); } })
      .to(row, { opacity: 0, duration: 0.12 })
      .add(() => row.classList.add("row-closing"))
      .fromTo(row, { height }, { height: 0, duration: 0.2, ease: "power2.inOut" });
  });
}
