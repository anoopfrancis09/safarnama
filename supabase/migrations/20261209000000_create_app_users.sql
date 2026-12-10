-- App profiles and roles. Supabase Auth (auth.users) owns credentials and sessions.
-- Run once in the Supabase SQL Editor or with the Supabase migration workflow.

create type public.app_user_role as enum ('admin', 'general_user');

create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text not null default '' check (char_length(full_name) <= 120),
  role public.app_user_role not null default 'general_user',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index users_role_idx on public.users (role);

-- Keep trigger helpers outside schemas exposed by the REST API.
create schema if not exists safarnama_private;
revoke all on schema safarnama_private from public;

create function safarnama_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.users (id, email, full_name)
  values (
    new.id,
    new.email,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''), 120)
  );
  return new;
end;
$$;

create trigger safarnama_auth_user_created
after insert on auth.users
for each row execute function safarnama_private.handle_new_user();

create function safarnama_private.sync_user_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.users set email = new.email where id = new.id;
  return new;
end;
$$;

create trigger safarnama_auth_user_email_changed
after update of email on auth.users
for each row
when (old.email is distinct from new.email)
execute function safarnama_private.sync_user_email();

create function safarnama_private.touch_user_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger safarnama_user_updated
before update on public.users
for each row execute function safarnama_private.touch_user_updated_at();

-- Backfill accounts that already exist in Supabase Auth.
insert into public.users (id, email, full_name)
select
  id,
  email,
  left(coalesce(raw_user_meta_data ->> 'full_name', raw_user_meta_data ->> 'name', ''), 120)
from auth.users
on conflict (id) do nothing;

-- This helper reads the role with its owner's privileges, avoiding recursive RLS.
-- It returns only whether the current authenticated user is an admin.
create function safarnama_private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.users
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

revoke all on function safarnama_private.handle_new_user() from public, anon, authenticated;
revoke all on function safarnama_private.sync_user_email() from public, anon, authenticated;
revoke all on function safarnama_private.touch_user_updated_at() from public, anon, authenticated;
revoke all on function safarnama_private.is_admin() from public, anon, authenticated;
grant usage on schema safarnama_private to authenticated;
grant execute on function safarnama_private.is_admin() to authenticated;

alter table public.users enable row level security;
revoke all on table public.users from anon, authenticated;
grant select on table public.users to authenticated;
grant update (full_name) on table public.users to authenticated;

create policy "Users read own profile or admins read profiles"
on public.users for select to authenticated
using (id = (select auth.uid()) or (select safarnama_private.is_admin()));

create policy "Users update own profile"
on public.users for update to authenticated
using (id = (select auth.uid()))
with check (id = (select auth.uid()));

-- No client INSERT/DELETE policy and no client UPDATE privilege for role or email.
-- Promote team members only from a trusted server or Supabase SQL Editor, e.g.:
-- update public.users set role = 'admin' where id = '<auth-user-uuid>'::uuid;
