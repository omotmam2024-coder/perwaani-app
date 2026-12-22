import { vi } from "vitest";
import { sb } from "./supabase";

const reply = (status, body) => vi.fn().mockResolvedValue(new Response(body, { status }));
beforeEach(() => localStorage.setItem("pw_session", JSON.stringify({ token: "tok" })));
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

test("rpc returns null for an empty 204 reply", async () => {
  vi.stubGlobal("fetch", reply(204, null));
  expect(await sb.rpc("set_flight_load", { p_flight: "F1" })).toBeNull();
});

test("rpc parses a JSON body", async () => {
  vi.stubGlobal("fetch", reply(200, JSON.stringify({ ok: 1 })));
  expect(await sb.rpc("f", {})).toEqual({ ok: 1 });
});

test("rpc throws on failure", async () => {
  vi.stubGlobal("fetch", reply(400, JSON.stringify({ message: "boom" })));
  await expect(sb.rpc("f", {})).rejects.toThrow(/boom/);
});
