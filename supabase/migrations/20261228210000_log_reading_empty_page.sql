-- Events that belong to no page (opening the library) were stored as page 0.
create or replace function public.log_reading(p_event jsonb, p_code text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_id bigint := private.current_user_id(p_code); v_name text := p_event->>'event_name'; v_book text := p_event->>'book_id';
begin
  if v_id is null or v_name not in ('library_open','library_hide','book_open','page_view','book_finish') then return; end if;
  if v_book is not null and not exists (select 1 from private.books where id = v_book) then return; end if;
  if (select count(*) from private.events where user_id = v_id and received_at > now() - interval '1 day') >= 3000 then return; end if;
  insert into private.events (event_uuid, event_name, user_id, book_id, page, session_id, device_id,
                              client_at, app_version, content_version)
  values ((p_event->>'event_uuid')::uuid, v_name, v_id, v_book, case when p_event->>'page' is not null then least(greatest((p_event->>'page')::int, 0), 100) end,
          (p_event->>'session_id')::uuid, (p_event->>'device_id')::uuid, (p_event->>'client_at')::timestamptz,
          left(p_event->>'app_version', 40), left(p_event->>'content_version', 40))
  on conflict (event_uuid) do nothing;
end $$;
update private.events set page = null where page = 0;
