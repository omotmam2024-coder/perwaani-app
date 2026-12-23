import { vi } from "vitest";
import { saveRecord } from "./records";
import { CHANGED_SINCE, NO_REPLY, auth, getSession, sb } from "./supabase";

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

describe("staying signed in", () => {
  const json = (status, body) => new Response(JSON.stringify(body), { status });
  const session = o => localStorage.setItem("pw_session", JSON.stringify({ token: "old", refreshToken: "r1", expiresAt: Date.now() + 3600e3, ...o }));
  const renewed = () => json(200, { access_token: "new", refresh_token: "r2", expires_in: 3600 });
  const server = answer => { const f = vi.fn(async (url, o) => answer(url.includes("refresh_token"), o?.headers?.Authorization)); vi.stubGlobal("fetch", f); return f; };

  test("an expired token is renewed once, before the records load", async () => {
    session({ expiresAt: Date.now() - 1000 });
    const f = server((renewing, token) => renewing ? renewed() : json(token === "Bearer new" ? 200 : 401, []));
    await Promise.all([sb.select("cargo"), sb.select("bookings"), sb.select("flights")]);
    expect(f.mock.calls.filter(c => c[0].includes("refresh_token"))).toHaveLength(1);
    expect(getSession()).toMatchObject({ token: "new", refreshToken: "r2" });
  });

  test("a token refused mid-way is renewed and the request sent again", async () => {
    session();
    server((renewing, token) => renewing ? renewed() : token === "Bearer new" ? json(200, [{ id: "C1" }]) : json(401, { code: "PGRST303", message: "JWT expired" }));
    expect(await sb.insert("cargo", { id: "C1" })).toEqual([{ id: "C1" }]);
  });

  test("a dropped connection keeps the session", async () => {
    session({ expiresAt: Date.now() - 1000 });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    await expect(sb.select("cargo")).rejects.toThrow(NO_REPLY);
    expect(getSession().refreshToken).toBe("r1");
    server(renewing => renewing ? json(503, {}) : json(200, []));
    await expect(sb.select("cargo")).rejects.toThrow(NO_REPLY);
    expect(getSession().refreshToken).toBe("r1");
  });

  test("a request that never answers stops after 30 seconds", async () => {
    vi.useFakeTimers();
    session();
    vi.stubGlobal("fetch", (_u, { signal }) => new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("aborted")))));
    const done = expect(sb.select("cargo")).rejects.toThrow(NO_REPLY);
    await vi.advanceTimersByTimeAsync(30001);
    await done;
    vi.useRealTimers();
  });
});

describe("saving", () => {
  const db = (...replies) => { const f = vi.fn(); replies.forEach(([status, body]) => f.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))); vi.stubGlobal("fetch", f); return f; };

  test("an edit of an old copy is refused", async () => {
    const f = db([200, []], [200, [{ updated_at: "2026-12-23T10:00:00.2+00:00" }]]);
    await expect(saveRecord("cargo", { id: "C1" }, { editing: true, updatedAt: "2026-12-23T10:00:00.1+00:00" })).rejects.toThrow(CHANGED_SINCE);
    expect(f.mock.calls[0][0]).toContain("updated_at=eq.2026-12-23T10%3A00%3A00.1%2B00%3A00");
  });

  test("a second try finds the first save", async () => {
    const taken = [409, { code: "23505", message: "duplicate key" }];
    db(taken, [200, [{ id: "C1", amount: 500, description: "Box", unit_kg: null }]]);
    expect(await saveRecord("cargo", { id: "C1", amount: "500.0", description: "Box", unit_kg: "" })).toMatchObject({ id: "C1" });
    db(taken, [200, [{ id: "C1", amount: 500, description: "Box" }]]);
    await expect(saveRecord("cargo", { id: "C1", amount: 700, description: "Box" })).rejects.toThrow(/first try was saved/);
  });
});

test("signing out with an expired token renews it so the server session really ends", async () => {
  const f = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ access_token: "new" }))).mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", f);
  await auth.signOut({ token: "old", refreshToken: "r", expiresAt: Date.now() - 1 });
  expect(f.mock.calls[1][0]).toContain("/logout?scope=local");
  expect(f.mock.calls[1][1].headers.Authorization).toBe("Bearer new");
});
