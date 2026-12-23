# admin-users Edge Function

Adds and removes Perwaani users, and resets their passwords, on the server. With it in place, public sign-up can be switched off, so nobody can create an account on their own.

- Only a signed-in **admin** can manage users. Everyone else is refused.
- **Adding** creates the login and the profile (name and role) together. If the profile can't be saved, the login is removed again, so no half-made account is left behind.
- **Removing** deletes the profile and the login, so the person can't sign in at all. An admin can't remove their own account.
- **Resetting a password** sets a new one of at least 8 characters. Admins change their own with **Change password** in the menu, which asks for the current one.
- The service-role key it uses is provided by Supabase on the server and never reaches the browser.

Role changes still happen in the app directly; `supabase/secure-writes.sql` limits them to admins.

## Deploy it (once)

Do these steps after `supabase/secure-writes.sql` has run.

**In the Supabase dashboard (no tools needed):**

1. Open the Perwaani project, then **Edge Functions**, then **Deploy a new function**, then **Via Editor**.
2. Name it exactly `admin-users`.
3. The editor shows one file, `index.ts`. Replace its contents with this folder's `index.ts`.
4. Add a second file named `handler.ts` and paste this folder's `handler.ts` into it.
5. Press **Deploy**. Leave "Verify JWT" (Enforce JWT verification) switched **on**.

**Or with the Supabase CLI**, from the repository folder:

```
npx supabase login
npx supabase link --project-ref gyxyivbxrheyoisermei
npx supabase functions deploy admin-users
```

## Then switch off public sign-up

1. In the dashboard, open **Authentication**, then **Sign In / Providers** (on older dashboards: **Authentication → Settings**).
2. Turn off **Allow new users to sign up**. Leave the Email provider itself on, so people can still sign in.
3. Save.

## Check it works

1. Sign in to the app as an admin, open **Users**, and add a test user.
2. Sign in as that user in a private window. It should work.
3. Remove the test user. Signing in as them should now fail.

`handler.test.ts` holds the tests for the function's rules: `node --test supabase/functions/admin-users/handler.test.ts` (Node 22.18 or later).
