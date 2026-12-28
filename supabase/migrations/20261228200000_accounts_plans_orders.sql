-- Accounts, plans, per-book content and orders.
-- Additive: the pilot functions get_library and log_event(p_code, p_event) keep working.

-- 1. One users dimension for pilot families (code) and signed-up parents (auth_user_id).
alter table private.users alter column code drop not null;
alter table private.users
  add column if not exists auth_user_id uuid unique references auth.users(id) on delete set null,
  add column if not exists email text,
  add column if not exists plan text not null default 'free'
    check (plan in ('free','early_bird','regular')),
  add column if not exists plan_since timestamptz;

-- Pilot families count as early birds: they have full access through their code.
update private.users set plan = 'early_bird', plan_since = coalesce(started_at, created_at)
where code is not null;

-- 2. Book metadata used by the shelf, and content stored per book so the server
--    can refuse a paid book instead of only hiding it.
alter table private.books
  add column if not exists level int,
  add column if not exists position int,
  add column if not exists bg text,
  add column if not exists cover text;

create table if not exists private.book_content (
  book_id    text primary key references private.books(id),
  html_gz    text not null,              -- gzip, base64
  version    text not null,
  updated_at timestamptz not null default now()
);
alter table private.book_content enable row level security;

-- 3. Prices. Change this one row to change what the site sells.
create table if not exists private.offer (
  id               int primary key default 1 check (id = 1),
  early_bird_price numeric(8,2) not null check (early_bird_price > 0),
  regular_price    numeric(8,2) not null check (regular_price > 0),
  early_bird_spots int not null check (early_bird_spots >= 0),
  sales_open       boolean not null default false,
  updated_at       timestamptz not null default now()
);
alter table private.offer enable row level security;
insert into private.offer (early_bird_price, regular_price, early_bird_spots)
values (49, 79, 50) on conflict (id) do nothing;

-- 4. Orders. Kept when an account is deleted, because receipts must be kept.
create table if not exists private.orders (
  id           uuid primary key default gen_random_uuid(),
  user_id      bigint references private.users(id) on delete set null,
  plan         text not null check (plan in ('early_bird','regular')),
  amount       numeric(8,2) not null,
  currency     text not null default 'ILS',
  status       text not null default 'pending' check (status in ('pending','paid','refunded')),
  provider_ref text unique,
  created_at   timestamptz not null default now(),
  paid_at      timestamptz,
  refunded_at  timestamptz
);
create index if not exists orders_user_idx on private.orders (user_id, created_at);
alter table private.orders enable row level security;

revoke all on all tables in schema private from public, anon, authenticated;

-- 5. Who is calling: the signed-in parent, or a pilot family with an active code.
create or replace function private.current_user_id(p_code text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_auth uuid := auth.uid(); v_id bigint;
begin
  if v_auth is not null then
    select id into v_id from private.users where auth_user_id = v_auth and active;
    if v_id is null then
      insert into private.users (auth_user_id, email, label, source, active, started_at)
      select u.id, u.email, coalesce(u.email, 'parent'), 'signup', true, now()
      from auth.users u where u.id = v_auth
      on conflict (auth_user_id) do nothing
      returning id into v_id;
      if v_id is null then  -- another request created it, or the account was switched off
        select id into v_id from private.users where auth_user_id = v_auth and active;
      end if;
    end if;
    return v_id;
  end if;
  select id into v_id from private.users
  where code = p_code and active and (expires_at is null or expires_at > now());
  return v_id;
end $$;

create or replace function private.current_offer()
returns table (plan text, price numeric, regular_price numeric, spots_left int, sales_open boolean)
language sql stable security definer set search_path = '' as $$
  select case when s.left_ > 0 then 'early_bird' else 'regular' end,
         case when s.left_ > 0 then o.early_bird_price else o.regular_price end,
         o.regular_price, s.left_, o.sales_open
  from private.offer o
  cross join lateral (
    select greatest(0, o.early_bird_spots - (
      select count(*) from private.orders where plan = 'early_bird' and status = 'paid'))::int as left_
  ) s
$$;

-- 6. What the page can call.
create or replace function public.get_shelf(p_code text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id bigint := private.current_user_id(p_code); v_user private.users; v_full boolean; v_offer record;
begin
  select * into v_offer from private.current_offer();
  if v_id is null then
    return jsonb_build_object('user', null, 'offer', to_jsonb(v_offer),
      'samples', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'bg', b.bg, 'cover', b.cover)
                    order by b.level, b.position), '[]') from private.books b where b.is_free and b.retired_at is null),
      'total', (select count(*) from private.books b where b.retired_at is null and b.cover is not null));
  end if;
  select * into v_user from private.users where id = v_id;
  v_full := v_user.plan <> 'free';
  return jsonb_build_object(
    'user', jsonb_build_object('plan', v_user.plan, 'email', v_user.email, 'by_code', v_user.auth_user_id is null),
    'offer', to_jsonb(v_offer),
    'books', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'pages', b.pages,
                'level', b.level, 'bg', b.bg, 'cover', b.cover) order by b.level, b.position), '[]')
              from private.books b join private.book_content c on c.book_id = b.id
              where b.retired_at is null and (v_full or b.is_free)),
    'locked', (select coalesce(jsonb_object_agg(level, n), '{}') from (
                select b.level, count(*) n from private.books b join private.book_content c on c.book_id = b.id
                where b.retired_at is null and not v_full and b.is_free is not true group by b.level) x),
    'read', (select coalesce(jsonb_agg(distinct e.book_id), '[]') from private.events e
             where e.user_id = v_id and e.event_name = 'book_finish'),
    'last', (select jsonb_build_object('book', e.book_id, 'page', e.page) from private.events e
             where e.user_id = v_id and e.event_name = 'page_view'
             order by e.received_at desc, e.id desc limit 1));
end $$;

create or replace function public.get_book(p_id text, p_code text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id bigint := private.current_user_id(p_code); v jsonb;
begin
  if v_id is null then return null; end if;
  select jsonb_build_object('html', c.html_gz, 'version', c.version) into v
  from private.books b join private.book_content c on c.book_id = b.id
  where b.id = p_id and b.retired_at is null
    and (b.is_free or (select plan from private.users where id = v_id) <> 'free');
  return v;
end $$;

create or replace function public.log_reading(p_event jsonb, p_code text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id bigint := private.current_user_id(p_code); v_name text := p_event->>'event_name'; v_book text := p_event->>'book_id';
begin
  if v_id is null or v_name not in ('library_open','library_hide','book_open','page_view','book_finish') then return; end if;
  if v_book is not null and not exists (select 1 from private.books where id = v_book) then return; end if;
  if (select count(*) from private.events where user_id = v_id and received_at > now() - interval '1 day') >= 3000 then return; end if;
  insert into private.events (event_uuid, event_name, user_id, book_id, page, session_id, device_id,
                              client_at, app_version, content_version)
  values ((p_event->>'event_uuid')::uuid, v_name, v_id, v_book, least(greatest((p_event->>'page')::int, 0), 100),
          (p_event->>'session_id')::uuid, (p_event->>'device_id')::uuid, (p_event->>'client_at')::timestamptz,
          left(p_event->>'app_version', 40), left(p_event->>'content_version', 40))
  on conflict (event_uuid) do nothing;
end $$;

-- 7. Called only by the server functions (service role), never by the page.
create or replace function public.create_order(p_auth_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_user private.users; v_offer record; v_order uuid;
begin
  select * into v_user from private.users where auth_user_id = p_auth_user and active;
  if v_user.id is null then return jsonb_build_object('error', 'no_account'); end if;
  if v_user.plan <> 'free' then return jsonb_build_object('error', 'already_paid'); end if;
  select * into v_offer from private.current_offer();
  if not v_offer.sales_open then return jsonb_build_object('error', 'sales_closed'); end if;
  insert into private.orders (user_id, plan, amount) values (v_user.id, v_offer.plan, v_offer.price)
  returning id into v_order;
  return jsonb_build_object('order_id', v_order, 'plan', v_offer.plan, 'amount', v_offer.price, 'email', v_user.email);
end $$;

create or replace function public.complete_order(p_order uuid, p_ref text, p_amount numeric, p_currency text)
returns text language plpgsql security definer set search_path = '' as $$
declare v private.orders;
begin
  select * into v from private.orders where id = p_order for update;
  if v.id is null then return 'unknown_order'; end if;
  if v.status = 'paid' then return 'already_paid'; end if;
  if v.status <> 'pending' then return 'not_pending'; end if;
  if p_ref is null or p_currency <> v.currency or p_amount <> v.amount then return 'mismatch'; end if;
  if exists (select 1 from private.orders where provider_ref = p_ref) then return 'reference_reused'; end if;
  update private.orders set status = 'paid', paid_at = now(), provider_ref = p_ref where id = v.id;
  update private.users set plan = v.plan, plan_since = now() where id = v.user_id;
  return 'paid';
end $$;

-- Run after refunding in Morning:  select private.mark_refunded('<order id>');
create or replace function private.mark_refunded(p_order uuid)
returns void language plpgsql set search_path = '' as $$
declare v_user bigint;
begin
  update private.orders set status = 'refunded', refunded_at = now()
  where id = p_order and status = 'paid' returning user_id into v_user;
  if not found then raise exception 'order % is not paid', p_order; end if;
  update private.users set plan = 'free', plan_since = now() where id = v_user;
end $$;

create or replace view private.report_plans as
select u.plan, count(*) as users,
       count(*) filter (where u.code is not null) as pilot_families,
       coalesce(sum(o.amount), 0) as revenue
from private.users u left join private.orders o on o.user_id = u.id and o.status = 'paid'
group by u.plan;
revoke all on private.report_plans from public, anon, authenticated;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.get_shelf(text), public.get_book(text, text), public.log_reading(jsonb, text),
  public.create_order(uuid), public.complete_order(uuid, text, numeric, text) from public, anon, authenticated;
grant execute on function public.get_shelf(text), public.get_book(text, text), public.log_reading(jsonb, text)
  to anon, authenticated;
grant execute on function public.create_order(uuid), public.complete_order(uuid, text, numeric, text) to service_role;
