-- Shared lobby call channel remains connected across the lobby/player transition.
create function private.is_cinema_lobby_call_member()
returns boolean
language sql stable security definer set search_path=''
as $$
  select (select auth.uid()) is not null
    and private.has_watch_alias()
    and exists (
      select 1 from private.cinema_lobby l
      join public.watch_aliases a on a.user_id=(select auth.uid())
      where l.singleton=1 and (
        (a.persona='Kittu' and l.kittu_uid=a.user_id and l.kittu_seen>now()-interval '80 seconds')
        or (a.persona='Subbu' and l.subbu_uid=a.user_id and l.subbu_seen>now()-interval '80 seconds')
      )
    )
$$;
revoke all on function private.is_cinema_lobby_call_member() from public,anon;
grant execute on function private.is_cinema_lobby_call_member() to authenticated;

create policy "Active lobby members receive call signals" on realtime.messages
for select to authenticated using (
  extension in ('broadcast','presence')
  and (select realtime.topic())='lobby:00000000-0000-0000-0000-000000000001'
  and (select private.is_cinema_lobby_call_member())
);
create policy "Active lobby members send call signals" on realtime.messages
for insert to authenticated with check (
  extension in ('broadcast','presence')
  and (select realtime.topic())='lobby:00000000-0000-0000-0000-000000000001'
  and (select private.is_cinema_lobby_call_member())
);
