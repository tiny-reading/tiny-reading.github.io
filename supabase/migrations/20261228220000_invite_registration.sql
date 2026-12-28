-- Invitation links: the first family to open one registers on it. Later phones confirm the
-- registered email, so a forwarded link does not mix two families. No email is sent.
alter table private.users
  add column if not exists registration text not null default 'none'
    check (registration in ('none','open','done')),   -- none: the code alone gives access
  add column if not exists failed_tries int not null default 0;

create table if not exists private.devices (
  token_hash bytea primary key,
  user_id    bigint not null references private.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists devices_user_idx on private.devices (user_id);
alter table private.devices enable row level security;
revoke all on private.devices from public, anon, authenticated;

create or replace function private.user_for_code(p_code text)
returns bigint language sql stable security definer set search_path = '' as $$
  select u.id from private.users u
  where u.active and (u.expires_at is null or u.expires_at > now())
    and ((u.code = p_code and u.registration = 'none')
      or u.id = (select d.user_id from private.devices d where d.token_hash = sha256(convert_to(p_code, 'UTF8'))));
$$;

create or replace function private.current_user_id(p_code text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_auth uuid := auth.uid(); v_id bigint;
begin
  if v_auth is null then return private.user_for_code(p_code); end if;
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
end $$;

create or replace function public.get_invite(p_code text)
returns text language sql stable security definer set search_path = '' as $$
  select registration from private.users
  where code = p_code and active and (expires_at is null or expires_at > now()) and registration <> 'none';
$$;

create or replace function public.register_invite(p_code text, p_email text, p_name text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v private.users; v_token text; v_email text := lower(trim(p_email)); v_name text := left(trim(coalesce(p_name, '')), 60);
begin
  select * into v from private.users where code = p_code and active and (expires_at is null or expires_at > now()) for update;
  if v.id is null or v.registration = 'none' then return jsonb_build_object('error', 'inactive'); end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 200 then return jsonb_build_object('error', 'email'); end if;
  if v.registration = 'open' then
    if v_name = '' then return jsonb_build_object('error', 'name'); end if;
    update private.users set label = v_name, email = v_email, registration = 'done',
      source = coalesce(source, 'invite'), started_at = now() where id = v.id;
  else
    if v.failed_tries >= 10 then return jsonb_build_object('error', 'blocked'); end if;
    if v.email is distinct from v_email then
      update private.users set failed_tries = failed_tries + 1 where id = v.id;
      return jsonb_build_object('error', 'wrong_email');
    end if;
    if (select count(*) from private.devices where user_id = v.id) >= 6 then return jsonb_build_object('error', 'too_many_devices'); end if;
    update private.users set failed_tries = 0 where id = v.id;
  end if;
  v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into private.devices (token_hash, user_id) values (sha256(convert_to(v_token, 'UTF8')), v.id);
  return jsonb_build_object('token', v_token);
end $$;

revoke all on function private.user_for_code(text), private.current_user_id(text) from public, anon, authenticated;
revoke all on function public.get_invite(text), public.register_invite(text, text, text) from public, anon, authenticated;
grant execute on function public.get_invite(text), public.register_invite(text, text, text) to anon, authenticated;

update private.users set registration = 'open' where id between 1 and 4 and code is not null;
