import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { IDLE_LIMIT, IDLE_WARNING, idleTooLong, markActive, useIdle } from "./idle";

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => vi.useRealTimers());
const pass = ms => act(() => { vi.advanceTimersByTime(ms); });
const click = () => act(() => { window.dispatchEvent(new Event("pointerdown")); });

test("warns, then signs out once nobody has used it", () => {
  const out = vi.fn(), { result } = renderHook(() => useIdle(true, out));
  pass(IDLE_LIMIT - IDLE_WARNING - 20000);
  expect(result.current.warning).toBe(false);
  pass(30000);
  expect(result.current.warning).toBe(true);
  expect(out).not.toHaveBeenCalled();
  pass(IDLE_WARNING);
  expect(out).toHaveBeenCalled();
});

test("using the app, or choosing to stay, starts the time again", () => {
  const out = vi.fn(), { result } = renderHook(() => useIdle(true, out));
  pass(IDLE_LIMIT / 2); click(); pass(IDLE_LIMIT / 2 + 60000);
  expect(result.current.warning).toBe(false);
  pass(IDLE_LIMIT / 2 - IDLE_WARNING);
  expect(result.current.warning).toBe(true);
  act(() => result.current.stay());
  expect(result.current.warning).toBe(false);
  pass(IDLE_LIMIT / 2);
  expect(out).not.toHaveBeenCalled();
});

test("work in another tab counts", () => {
  const out = vi.fn(); renderHook(() => useIdle(true, out));
  pass(IDLE_LIMIT - 60000); markActive(); pass(IDLE_LIMIT / 2);
  expect(out).not.toHaveBeenCalled();
});

test("the first click after sleep doesn't keep an old session alive", () => {
  const out = vi.fn(); renderHook(() => useIdle(true, out));
  localStorage.setItem("pw_active", String(Date.now() - IDLE_LIMIT - 1));
  click();
  expect(out).toHaveBeenCalledTimes(1);
  expect(idleTooLong()).toBe(true);
});

test("a first visit, or a clock put back, starts counting from now", () => {
  expect(idleTooLong()).toBe(false);
  localStorage.setItem("pw_active", String(Date.now() + 9e9));
  expect(idleTooLong()).toBe(false);
  expect(Number(localStorage.getItem("pw_active"))).toBe(Date.now());
});
