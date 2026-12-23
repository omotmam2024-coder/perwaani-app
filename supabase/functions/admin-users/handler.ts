// Decisions for the admin-users Edge Function, kept free of Deno and Supabase
// imports so they can be tested on their own. index.ts connects them to
// Supabase.
//
// Only a signed-in admin may create or remove users. Accounts are created with
// the service-role key on the server, so public sign-up can stay switched off.

export const ROLES = ["admin", "manager", "staff", "viewer"];

export type Profile = { id: number | string; auth_id: string; email: string; full_name: string; role: string };

export type Deps = {
  // The signed-in user behind the request's Authorization header, or null.
  caller(authHeader: string): Promise<{ id: string } | null>;
  roleOf(authId: string): Promise<string | null>;
  createLogin(email: string, password: string, fullName: string): Promise<{ id: string } | { error: string }>;
  setPassword(authId: string, password: string): Promise<{ error?: string }>;
  deleteLogin(authId: string): Promise<{ error?: string }>;
  insertProfile(p: Omit<Profile, "id">): Promise<{ profile: Profile } | { error: string }>;
  findProfile(id: number | string): Promise<Profile | null>;
  deleteProfile(id: number | string): Promise<{ error?: string }>;
  // Adds a line to the app's history. Never includes a password.
  log(byAuthId: string, action: "added" | "changed" | "deleted", about: Profile, before: Record<string, string> | null, after: Record<string, string> | null): Promise<void>;
};

export const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (status: number, message: string) => reply(status, { error: message });

const MIN_PASSWORD = 8;
const TOO_SHORT = `Use a password of at least ${MIN_PASSWORD} characters.`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function handle(req: Request, deps: Deps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail(405, "Use POST.");

  const me = await deps.caller(req.headers.get("Authorization") ?? "");
  if (!me) return fail(401, "Sign in again, then retry.");
  if ((await deps.roleOf(me.id)) !== "admin") return fail(403, "Only an administrator can manage users.");

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail(400, "The request wasn't readable. Reload the page and try again."); }

  if (body.action === "create") {
    const email = String(body.email ?? "").trim().toLowerCase();
    const fullName = String(body.full_name ?? "").trim();
    const password = String(body.password ?? "");
    const role = String(body.role ?? "");
    if (!EMAIL.test(email)) return fail(400, "Enter a valid email address.");
    if (fullName.length < 2) return fail(400, "Enter the user's full name.");
    if (password.length < MIN_PASSWORD) return fail(400, TOO_SHORT);
    if (!ROLES.includes(role)) return fail(400, "Choose a role: admin, manager, staff or viewer.");

    const login = await deps.createLogin(email, password, fullName);
    if ("error" in login) {
      const taken = /already|registered|exists/i.test(login.error);
      return fail(taken ? 409 : 400, taken ? "An account with this email already exists." : login.error);
    }
    const saved = await deps.insertProfile({ auth_id: login.id, email, full_name: fullName, role });
    if ("error" in saved) {
      await deps.deleteLogin(login.id);   // don't leave a login with no profile behind
      return fail(500, "The user couldn't be saved, so nothing was created: " + saved.error);
    }
    await deps.log(me.id, "added", saved.profile, null, { full_name: fullName, email, role });
    return reply(200, { user: saved.profile });
  }

  if (body.action === "delete") {
    const profile = await deps.findProfile(body.id as number | string);
    if (!profile) return fail(404, "That user no longer exists. Reload the page.");
    if (profile.auth_id === me.id) return fail(400, "You can't remove your own account.");
    const gone = await deps.deleteProfile(profile.id);
    if (gone.error) return fail(500, "The user couldn't be removed: " + gone.error);
    await deps.log(me.id, "deleted", profile, { full_name: profile.full_name, email: profile.email, role: profile.role }, null);
    const loginGone = await deps.deleteLogin(profile.auth_id);
    if (loginGone.error) return reply(200, { removed: true, warning: "The profile was removed, but the login couldn't be deleted: " + loginGone.error });
    return reply(200, { removed: true });
  }

  if (body.action === "reset_password") {
    const password = String(body.password ?? "");
    if (password.length < MIN_PASSWORD) return fail(400, TOO_SHORT);
    const profile = await deps.findProfile(body.id as number | string);
    if (!profile) return fail(404, "That user no longer exists. Reload the page.");
    // Changing your own asks for the current password, so it has its own form
    if (profile.auth_id === me.id) return fail(400, "Use Change password to change your own.");
    const done = await deps.setPassword(profile.auth_id, password);
    if (done.error) return fail(500, "The password couldn't be reset: " + done.error);
    await deps.log(me.id, "changed", profile, { password: "old password" }, { password: "reset by an admin" });
    return reply(200, { reset: true });
  }

  return fail(400, "Unknown action.");
}
