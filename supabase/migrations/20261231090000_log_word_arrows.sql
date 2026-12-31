-- Log every press on the word arrows: which way, and which word it moved to.
alter table private.events add column word integer, add column word_text text;
comment on column private.events.word is 'Arrow presses only: position on the page (from 1) of the word the press moved to';
alter table private.events drop constraint events_event_name_check, add constraint events_event_name_check
  check (event_name in ('library_open','library_hide','book_open','page_view','book_finish','word_next','word_back'));

create or replace function public.log_reading(p_event jsonb, p_code text default null::text)
 returns void language plpgsql security definer set search_path to ''
as $function$
declare v_id bigint := private.current_user_id(p_code); v_name text := p_event->>'event_name'; v_book text := p_event->>'book_id';
  v_arrow boolean := coalesce(v_name in ('word_next','word_back'), false);
  v_limit int := (case when v_arrow then 20000 else 3000 end); -- arrow presses have their own daily limit, so they never push out the other events
begin
  if v_id is null or v_name is null or v_name not in ('library_open','library_hide','book_open','page_view','book_finish','word_next','word_back') then return; end if;
  if v_book is not null and not exists (select 1 from private.books where id = v_book) then return; end if;
  if (select count(*) from private.events where user_id = v_id and received_at > now() - interval '1 day'
        and (event_name in ('word_next','word_back')) = v_arrow) >= v_limit then return; end if;
  insert into private.events (event_uuid, event_name, user_id, book_id, page, session_id, device_id,
                              client_at, app_version, content_version, word, word_text)
  values ((p_event->>'event_uuid')::uuid, v_name, v_id, v_book, case when p_event->>'page' is not null then least(greatest((p_event->>'page')::int, 0), 100) end,
          (p_event->>'session_id')::uuid, (p_event->>'device_id')::uuid, (p_event->>'client_at')::timestamptz,
          left(p_event->>'app_version', 40), left(p_event->>'content_version', 40),
          case when v_arrow then least(greatest((p_event->>'word')::int, 0), 500) end,
          case when v_arrow then left(p_event->>'word_text', 40) end)
  on conflict (event_uuid) do nothing;
end $function$;

create view private.report_arrows as
select u.id as "מזהה", u.label as "משפחה", b.title as "ספר", e.page as "עמוד",
  count(*) filter (where e.event_name = 'word_next') as "לחיצות קדימה",
  count(*) filter (where e.event_name = 'word_back') as "לחיצות אחורה",
  max(e.word) as "המילה הרחוקה ביותר",
  max(e.received_at) as "פעם אחרונה"
from private.events e join private.users u on u.id = e.user_id join private.books b on b.id = e.book_id
where e.event_name in ('word_next','word_back')
group by u.id, b.id, e.page order by u.id, b.title, e.page;
