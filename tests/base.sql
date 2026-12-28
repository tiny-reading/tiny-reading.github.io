-- Minimal copy of the live project before the migration, plus the parts of Supabase it relies on.
create role anon; create role authenticated; create role service_role;
create schema auth; create schema private;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create table private.users (id bigint generated always as identity primary key, code text not null unique, label text not null,
  active boolean not null default true, expires_at timestamptz, created_at timestamptz not null default now(), source text,
  started_at timestamptz, updated_at timestamptz not null default now());
create table private.books (id text primary key, title text not null, pages int not null, grade int, set_name text,
  is_free boolean not null default false, retired_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table private.events (id bigint generated always as identity primary key, event_uuid uuid not null unique,
  event_name text not null check (event_name in ('library_open','library_hide','book_open','page_view','book_finish')),
  user_id bigint not null references private.users(id), book_id text references private.books(id), page int,
  session_id uuid not null, device_id uuid not null, client_at timestamptz, received_at timestamptz not null default now(),
  app_version text, content_version text);
insert into private.users (code, label) select 'invite'||n, 'family '||n from generate_series(1,4) n;
insert into private.users (code, label) values ('goodcode','family 5'), ('deadcode','family 6');
update private.users set active = false where code = 'deadcode';
grant usage on schema public to anon, authenticated, service_role;
create function private.user_for_code(p_code text) returns bigint language sql stable as $$ select 1::bigint $$;
