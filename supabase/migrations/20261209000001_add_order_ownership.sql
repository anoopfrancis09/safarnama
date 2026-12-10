-- Run after 20261209000000_create_app_users.sql.
-- Links checkout and order records to Supabase Auth users.

-- The initial admin is admin_muse (admin_muse@musealbums.com). Create its Auth
-- identity through the Auth Admin API, then set this profile's role to admin.
-- Do not put an Auth password in SQL: direct auth.users inserts are unsupported,
-- and migration files are normally retained in source control and SQL logs.

alter table public.checkouts
  add column user_id uuid references auth.users (id) on delete set null;
alter table public.orders
  add column user_id uuid references auth.users (id) on delete set null;

create index checkouts_user_id_created_at_idx on public.checkouts (user_id, created_at desc);
create index orders_user_id_created_at_idx on public.orders (user_id, created_at desc);

-- Historical orders with an already linked checkout inherit its owner when known.
update public.orders as orders
set user_id = checkouts.user_id
from public.checkouts as checkouts
where orders.user_id is null
  and checkouts.user_id is not null
  and (orders.app_cart_id = checkouts.app_cart_id or orders.app_order_id = checkouts.app_order_id);

create function safarnama_private.require_checkout_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.user_id is null then
    raise exception 'A checkout must belong to a signed-in user';
  end if;
  if tg_op = 'UPDATE' then
    if old.user_id is not null and new.user_id is distinct from old.user_id then
      raise exception 'Checkout ownership cannot change';
    end if;
  end if;
  return new;
end;
$$;

create trigger safarnama_checkout_owner
before insert or update on public.checkouts
for each row execute function safarnama_private.require_checkout_owner();

create function safarnama_private.require_order_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is null then
    new.user_id := (
      select checkouts.user_id
      from public.checkouts as checkouts
      where (new.app_cart_id is not null and checkouts.app_cart_id = new.app_cart_id)
         or (new.app_order_id is not null and checkouts.app_order_id = new.app_order_id)
      limit 1
    );
  end if;
  if tg_op = 'INSERT' and new.user_id is null then
    raise exception 'An order must belong to a signed-in user';
  end if;
  if tg_op = 'UPDATE' then
    if old.user_id is not null and new.user_id is distinct from old.user_id then
      raise exception 'Order ownership cannot change';
    end if;
  end if;
  return new;
end;
$$;

create trigger safarnama_order_owner
before insert or update on public.orders
for each row execute function safarnama_private.require_order_owner();

revoke all on function safarnama_private.require_checkout_owner() from public, anon, authenticated;
revoke all on function safarnama_private.require_order_owner() from public, anon, authenticated;

alter table public.checkouts enable row level security;
alter table public.orders enable row level security;
revoke all on table public.checkouts, public.orders from anon, authenticated;
grant select on table public.checkouts, public.orders to authenticated;

create policy "Customers read own checkouts and admins read all"
on public.checkouts for select to authenticated
using (user_id = (select auth.uid()) or (select safarnama_private.is_admin()));

create policy "Customers read own orders and admins read all"
on public.orders for select to authenticated
using (user_id = (select auth.uid()) or (select safarnama_private.is_admin()));

create table public.design_drafts (
  draft_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create index design_drafts_user_id_idx on public.design_drafts (user_id);
alter table public.design_drafts enable row level security;
revoke all on table public.design_drafts from anon, authenticated;
grant select on table public.design_drafts to authenticated;
create policy "Customers read own draft ownership and admins read all"
on public.design_drafts for select to authenticated
using (user_id = (select auth.uid()) or (select safarnama_private.is_admin()));
