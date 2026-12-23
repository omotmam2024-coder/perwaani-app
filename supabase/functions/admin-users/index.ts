// Supabase Edge Function: admin-users
// Creates and removes Perwaani users on the server, so public sign-up can be
// switched off. See supabase/functions/admin-users/README.md to deploy it.
//
// Supabase provides SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY
// to every Edge Function automatically. The service-role key stays on the
// server; it never reaches the browser.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { handle, type Deps } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const deps: Deps = {
  async caller(authHeader) {
    if (!authHeader.startsWith("Bearer ")) return null;
    const asCaller = createClient(url, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await asCaller.auth.getUser();
    return error || !data.user ? null : { id: data.user.id };
  },
  async roleOf(authId) {
    const { data } = await admin.from("app_users").select("role").eq("auth_id", authId).maybeSingle();
    return data?.role ?? null;
  },
  async createLogin(email, password, fullName) {
    const { data, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { full_name: fullName },
    });
    return error || !data.user ? { error: error?.message ?? "The account couldn't be created." } : { id: data.user.id };
  },
  async setPassword(authId, password) {
    const { error } = await admin.auth.admin.updateUserById(authId, { password });
    return error ? { error: error.message } : {};
  },
  async deleteLogin(authId) {
    const { error } = await admin.auth.admin.deleteUser(authId);
    return error ? { error: error.message } : {};
  },
  async insertProfile(p) {
    const { data, error } = await admin.from("app_users").insert(p).select().single();
    return error ? { error: error.message } : { profile: data };
  },
  async findProfile(id) {
    const { data } = await admin.from("app_users").select("*").eq("id", id).maybeSingle();
    return data ?? null;
  },
  async log(byAuthId, action, about, before, after) {
    const { data } = await admin.from("app_users").select("full_name").eq("auth_id", byAuthId).maybeSingle();
    const { error } = await admin.from("change_log").insert({
      user_id: byAuthId, user_name: data?.full_name ?? null, action, table_name: "app_users",
      record_id: String(about.id), label: about.full_name || about.email, old_values: before, new_values: after,
    });
    if (error) console.error("history:", error.message);   // the change itself is already made
  },
  async deleteProfile(id) {
    const { error } = await admin.from("app_users").delete().eq("id", id);
    return error ? { error: error.message } : {};
  },
};

Deno.serve((req) => handle(req, deps));
