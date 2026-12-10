# App users and authentication

Run both files in `migrations/` in filename order in the Supabase SQL Editor
or through Supabase migrations. If you already ran the first users migration,
run only `20261209000001_add_order_ownership.sql` now. Supabase Auth stores login credentials and sessions;
`public.users` stores the profile and one of two app roles: `general_user` or `admin`.
Existing Auth users are backfilled and new signups become `general_user` automatically.

The initial team account uses `admin_muse@musealbums.com` with the display name
`admin_muse`. After running the migration, create it through Supabase Auth's Admin
API with `scripts/create-admin.mjs`. Set `ADMIN_PASSWORD` to the initial password
you chose, then run `node scripts/create-admin.mjs` before enabling public signups. The password is deliberately
not committed to the migration: Supabase Auth does not support creating a login
by inserting directly into `auth.users`.

From the repository root in zsh, enter the requested initial password without
putting it in shell history:

```sh
read -s "ADMIN_PASSWORD?Initial admin password: "
echo
export ADMIN_PASSWORD
node scripts/create-admin.mjs
unset ADMIN_PASSWORD
```

For any later team member, create the account in Supabase Auth, then promote its
specific Auth user UUID in the SQL Editor:

```sql
update public.users
set role = 'admin'
where id = '<auth-user-uuid>'::uuid;
```

Client users can read their own profile and update only `full_name`. Admins can read
profiles. Client users cannot change roles or email in this table. Email changes
made through Supabase Auth are synchronized to the profile. Keep the Supabase secret
key on the server; never put it in the Vite frontend.

On Vercel, set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (or
`SUPABASE_SERVICE_ROLE_KEY`) as server environment variables. Login and
registration use the same-origin `/api/auth` route when frontend Supabase
settings are absent. You may also set `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` to use the browser Supabase client directly;
both are public settings. Never put the secret key in a `VITE_` variable.
The app verifies access tokens and reads roles from the database on checkout,
order, and admin API requests.

New checkout and order rows require a user ID. Historical rows without a linked
Auth user remain unassigned; they cannot safely be attributed by email alone.
