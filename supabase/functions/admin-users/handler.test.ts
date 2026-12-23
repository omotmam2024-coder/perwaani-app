// Tests for the admin-users decisions. Run with: node --test supabase/functions/admin-users/handler.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, type Deps, type Profile } from "./handler.ts";

function world() {
  const logins = new Map<string, string>([["a-1", "admin@perwaani.com"], ["s-1", "staff@perwaani.com"]]);
  const profiles: Profile[] = [
    { id: 1, auth_id: "a-1", email: "admin@perwaani.com", full_name: "Achol Admin", role: "admin" },
    { id: 2, auth_id: "s-1", email: "staff@perwaani.com", full_name: "Simon Staff", role: "staff" },
  ];
  const tokens: Record<string, string> = { "Bearer ADMIN": "a-1", "Bearer STAFF": "s-1" };
  const passwords: Record<string, string> = {};
  const log: unknown[][] = [];
  let failProfileInsert = false;
  const deps: Deps = {
    async caller(h) { return tokens[h] ? { id: tokens[h] } : null; },
    async roleOf(id) { return profiles.find(p => p.auth_id === id)?.role ?? null; },
    async createLogin(email) {
      if ([...logins.values()].includes(email)) return { error: "A user with this email address has already been registered" };
      const id = `u-${logins.size + 1}`; logins.set(id, email); return { id };
    },
    async log(by, action, about, before, after) { log.push([by, action, about.full_name, before, after]); },
    async setPassword(id, pw) { passwords[id] = pw; return {}; },
    async deleteLogin(id) { logins.delete(id); return {}; },
    async insertProfile(p) {
      if (failProfileInsert) return { error: "insert failed" };
      const profile = { id: profiles.length + 1, ...p }; profiles.push(profile); return { profile };
    },
    async findProfile(id) { return profiles.find(p => p.id === id) ?? null; },
    async deleteProfile(id) { profiles.splice(profiles.findIndex(p => p.id === id), 1); return {}; },
  };
  return { deps, logins, profiles, passwords, log, breakInsert: () => { failProfileInsert = true; } };
}

const call = (deps: Deps, token: string | null, body: unknown) =>
  handle(new Request("http://x/admin-users", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: token } : {}) },
    body: JSON.stringify(body),
  }), deps);

const newUser = { action: "create", email: "New@Perwaani.com ", full_name: " Nyakuoth Riek ", password: "secret12", role: "staff" };

test("signed-out callers are refused", async () => {
  const w = world();
  const res = await call(w.deps, null, newUser);
  assert.equal(res.status, 401);
  assert.equal(w.logins.size, 2);
});

test("only admins can create users", async () => {
  const w = world();
  const res = await call(w.deps, "Bearer STAFF", newUser);
  assert.equal(res.status, 403);
  assert.equal(w.logins.size, 2);
});

test("an admin creates a login and its profile", async () => {
  const w = world();
  const res = await call(w.deps, "Bearer ADMIN", newUser);
  assert.equal(res.status, 200);
  const { user } = await res.json();
  assert.equal(user.email, "new@perwaani.com");
  assert.equal(user.full_name, "Nyakuoth Riek");
  assert.equal(user.role, "staff");
  assert.equal(w.logins.get(user.auth_id), "new@perwaani.com");
});

test("bad input is refused before anything is created", async () => {
  const w = world();
  for (const bad of [{ email: "nope" }, { full_name: "A" }, { password: "123" }, { role: "owner" }]) {
    const res = await call(w.deps, "Bearer ADMIN", { ...newUser, ...bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal(w.logins.size, 2);
});

test("an email already in use is reported clearly", async () => {
  const w = world();
  const res = await call(w.deps, "Bearer ADMIN", { ...newUser, email: "staff@perwaani.com" });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /already exists/);
});

test("if the profile can't be saved, the new login is removed too", async () => {
  const w = world();
  w.breakInsert();
  const res = await call(w.deps, "Bearer ADMIN", newUser);
  assert.equal(res.status, 500);
  assert.equal(w.logins.size, 2);
});

test("removing a user deletes the profile and the login", async () => {
  const w = world();
  const res = await call(w.deps, "Bearer ADMIN", { action: "delete", id: 2 });
  assert.equal(res.status, 200);
  assert.equal(w.profiles.length, 1);
  assert.equal(w.logins.has("s-1"), false);
});

test("staff cannot remove users", async () => {
  const w = world();
  const res = await call(w.deps, "Bearer STAFF", { action: "delete", id: 1 });
  assert.equal(res.status, 403);
  assert.equal(w.profiles.length, 2);
});

test("an admin cannot remove themselves", async () => {
  const w = world();
  const res = await call(w.deps, "Bearer ADMIN", { action: "delete", id: 1 });
  assert.equal(res.status, 400);
  assert.equal(w.logins.has("a-1"), true);
});

test("browser preflight is answered", async () => {
  const w = world();
  const res = await handle(new Request("http://x/admin-users", { method: "OPTIONS" }), w.deps);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Access-Control-Allow-Headers") ?? "", /authorization/);
});

test("an admin can reset someone else's password, and nobody else can", async () => {
  const w = world();
  const body = { action: "reset_password", id: 2, password: "new-secret" };
  assert.equal((await call(w.deps, "Bearer STAFF", { ...body, id: 1 })).status, 403);
  assert.equal((await call(w.deps, null, body)).status, 401);
  assert.equal((await call(w.deps, "Bearer ADMIN", { ...body, password: "short12" })).status, 400);
  assert.equal((await call(w.deps, "Bearer ADMIN", { ...body, id: 1 })).status, 400);
  assert.equal((await call(w.deps, "Bearer ADMIN", { ...body, id: 99 })).status, 404);
  assert.deepEqual(w.passwords, {});
  assert.equal((await call(w.deps, "Bearer ADMIN", body)).status, 200);
  assert.deepEqual(w.passwords, { "s-1": "new-secret" });
  // in the history once, under the admin, without the password itself
  assert.equal(w.log.length, 1);
  assert.equal(w.log[0][0], "a-1");
  assert.equal(JSON.stringify(w.log).includes("new-secret"), false);
});
