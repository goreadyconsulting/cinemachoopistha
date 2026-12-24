-- Extend verified session leases to tolerate mobile timer throttling and brief outages.
-- Read/status polling now renews an already-owned lobby seat. Explicit leave is unchanged.
CREATE OR REPLACE FUNCTION public.cinema_lobby_action(p_action text DEFAULT 'status'::text, p_movie text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_uid uuid:=auth.uid();
 v_persona text;
 v_now timestamptz:=clock_timestamp();
 v_stale interval:=interval '15 minutes';
 l private.cinema_lobby%rowtype;
 v_both boolean;
 v_joined boolean;
 v_room uuid;
 v_phase text;
begin
 if v_uid is null or not private.has_watch_alias() then
   raise exception 'Enter your verified profile PIN first';
 end if;
 select a.persona into v_persona from public.watch_aliases a where a.user_id=v_uid;
 if v_persona not in ('Kittu','Subbu') or v_persona is null then
   raise exception 'This is a private cinema';
 end if;
 if p_action not in ('status','join','heartbeat','propose','vote','leave') or p_action is null then
   raise exception 'Unsupported lobby action';
 end if;
 select * into l from private.cinema_lobby where singleton=1 for update;
 if not found then raise exception 'Lobby is not configured'; end if;

 -- Reclaim sessions whose owner stopped sending heartbeats.
 if l.kittu_uid is not null and (l.kittu_seen is null or l.kittu_seen<v_now-v_stale) then
   l.kittu_uid:=null;l.kittu_seen:=null;l.kittu_pick:=null;l.kittu_vote:=null;
   l.selected_path:=null;
 end if;
 if l.subbu_uid is not null and (l.subbu_seen is null or l.subbu_seen<v_now-v_stale) then
   l.subbu_uid:=null;l.subbu_seen:=null;l.subbu_pick:=null;l.subbu_vote:=null;
   l.selected_path:=null;
 end if;
 if l.kittu_uid is null and l.subbu_uid is null then
   l.kittu_pick:=null;l.subbu_pick:=null;l.kittu_vote:=null;l.subbu_vote:=null;l.selected_path:=null;
 end if;
 if l.selected_path is null then
   -- A new pair must actively agree again.
   if l.kittu_uid is null or l.subbu_uid is null then
     l.kittu_vote:=null;l.subbu_vote:=null;
   end if;
 end if;
 v_joined:=(case when v_persona='Kittu' then l.kittu_uid=v_uid else l.subbu_uid=v_uid end);
 v_joined:=coalesce(v_joined,false);
 -- Successful status requests are also heartbeats for the current verified seat.
 if p_action='status' and v_joined then
   if v_persona='Kittu' then l.kittu_seen:=v_now;
   else l.subbu_seen:=v_now; end if;
 end if;

 if p_action='join' then
   if v_persona='Kittu' then
     if l.kittu_uid is not null and l.kittu_uid<>v_uid then
       raise exception 'Kittu is already here on another device';
     end if;
     l.kittu_uid:=v_uid;l.kittu_seen:=v_now;
   else
     if l.subbu_uid is not null and l.subbu_uid<>v_uid then
       raise exception 'Subbu is already here on another device';
     end if;
     l.subbu_uid:=v_uid;l.subbu_seen:=v_now;
   end if;
   v_joined:=true;
 elsif p_action='leave' then
   if v_joined then
     if v_persona='Kittu' then
       l.kittu_uid:=null;l.kittu_seen:=null;l.kittu_pick:=null;l.kittu_vote:=null;
     else
       l.subbu_uid:=null;l.subbu_seen:=null;l.subbu_pick:=null;l.subbu_vote:=null;
     end if;
     l.selected_path:=null;
     l.kittu_vote:=null;l.subbu_vote:=null;
   end if;
   v_joined:=false;
 elsif p_action<>'status' then
   if not v_joined then raise exception 'Join the movie-night lobby first'; end if;
   if v_persona='Kittu' then l.kittu_seen:=v_now;
   else l.subbu_seen:=v_now; end if;
   if p_action in ('propose','vote') then
     if l.kittu_uid is null or l.subbu_uid is null then
       raise exception 'Wait until both viewers have joined';
     end if;
     if l.selected_path is not null then
       raise exception 'You already agreed on a movie';
     end if;
     if p_movie is null or length(p_movie)>500 or p_movie='' then
       raise exception 'Choose a movie from the library';
     end if;
   end if;
   if p_action='propose' then
     if not exists(
       select 1 from storage.objects o where o.bucket_id='cinema-library'
         and o.name=p_movie and (lower(o.name) like '%.mp4'
           or lower(o.name) like '%.webm' or lower(o.name) like '%.mkv')
     ) then raise exception 'Movie not found in the library'; end if;
     if v_persona='Kittu' then l.kittu_pick:=p_movie;
     else l.subbu_pick:=p_movie; end if;
     l.kittu_vote:=null;l.subbu_vote:=null;
   elsif p_action='vote' then
     if l.kittu_pick is null or l.subbu_pick is null then
       raise exception 'Both viewers must recommend a movie first';
     end if;
     if p_movie<>l.kittu_pick and p_movie<>l.subbu_pick then
       raise exception 'Choose one of your two recommended films';
     end if;
     if v_persona='Kittu' then l.kittu_vote:=p_movie;
     else l.subbu_vote:=p_movie; end if;
     if l.kittu_vote is not null and l.kittu_vote=l.subbu_vote then
       l.selected_path:=p_movie;
       select h.room_id into v_room from public.cinema_home h where h.singleton=1;
       if v_room is null then raise exception 'Shared cinema is unavailable'; end if;
       update public.watch_rooms r set library_path=p_movie,
         video_id=null,position_seconds=0,is_playing=false,
         playback_updated_at=clock_timestamp(),revision=revision+1
         where r.id=v_room;
     end if;
   end if;
 end if;
 v_both:=(l.kittu_uid is not null and l.subbu_uid is not null);
 v_phase:=case when v_both and l.selected_path is not null then 'watching'
          when v_both then 'choosing' else 'waiting' end;
 update private.cinema_lobby set
   kittu_uid=l.kittu_uid,subbu_uid=l.subbu_uid,
   kittu_seen=l.kittu_seen,subbu_seen=l.subbu_seen,
   kittu_pick=l.kittu_pick,subbu_pick=l.subbu_pick,
   kittu_vote=l.kittu_vote,subbu_vote=l.subbu_vote,
   selected_path=l.selected_path,updated_at=v_now
 where singleton=1;
 return jsonb_build_object(
   'joined',v_joined,'phase',v_phase,
   'kittu_here',l.kittu_uid is not null,
   'subbu_here',l.subbu_uid is not null,
   'kittu_pick',l.kittu_pick,'subbu_pick',l.subbu_pick,
   'kittu_vote',l.kittu_vote,'subbu_vote',l.subbu_vote,
   'selected_path',l.selected_path
 );
end;
$function$;

CREATE OR REPLACE FUNCTION public.enter_shared_cinema()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid:=auth.uid(); v_persona text; v_room uuid;
 v_same integer; v_others integer; v_last_seen timestamptz;
begin
  if v_uid is null then raise exception 'Choose a profile first'; end if;
  if not private.has_watch_alias() then raise exception 'PIN required'; end if;
  select persona into v_persona from public.watch_aliases where user_id=v_uid;
  if v_persona not in ('Kittu','Subbu') or v_persona is null
  then raise exception 'Only Kittu and Subbu may enter'; end if;

  -- The singleton row lock serializes overlapping first/second entrance attempts.
  select room_id into v_room from public.cinema_home where singleton=1 for update;
  if v_room is null then raise exception 'Cinema is not configured'; end if;

  select count(*) into v_same
  from public.watch_members m
  where m.room_id=v_room and m.user_id<>v_uid and m.persona=v_persona
    and m.last_seen_at>now()-interval '15 minutes';
  if v_same>0 then raise exception '% is already watching',v_persona; end if;
  select count(*) into v_others
  from public.watch_members m
  where m.room_id=v_room and m.user_id<>v_uid
    and m.last_seen_at>now()-interval '15 minutes';
  if v_others>=2 then raise exception 'The cinema already has two viewers'; end if;

  -- If nobody is still watching, stop a stale playing session at its last heartbeat.
  if v_others=0 and not exists(
    select 1 from public.watch_members m
    where m.room_id=v_room and m.user_id=v_uid
      and m.last_seen_at>now()-interval '15 minutes'
  ) then
    select max(m.last_seen_at) into v_last_seen from public.watch_members m
      where m.room_id=v_room;
    update public.watch_rooms r set
      position_seconds=least(864000,r.position_seconds+
        greatest(0,extract(epoch from (
          least(now(),coalesce(v_last_seen,now())+interval '25 seconds')-
          r.playback_updated_at
        )))),
      is_playing=false,
      playback_updated_at=clock_timestamp(),
      revision=r.revision+1
    where r.id=v_room and r.is_playing=true;
  end if;

  insert into public.watch_members(room_id,user_id,persona,last_seen_at)
  values(v_room,v_uid,v_persona,clock_timestamp())
  on conflict(room_id,user_id) do update
   set persona=excluded.persona,last_seen_at=excluded.last_seen_at;
  return v_room;
end;
$function$;

CREATE OR REPLACE FUNCTION public.keep_watch_seat(p_room_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid := auth.uid();
  v_updated integer;
begin
  if v_user is null then return false; end if;
  if not private.has_watch_alias() then return false; end if;
  update public.watch_members m
     set last_seen_at=clock_timestamp()
   where m.room_id=p_room_id and m.user_id=v_user
     and m.last_seen_at > now() - interval '15 minutes';
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$function$;

CREATE OR REPLACE FUNCTION public.leave_shared_cinema()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_room uuid; v_user uuid:=auth.uid();
begin
 if v_user is null then return; end if;
 select room_id into v_room from public.cinema_home where singleton=1 for update;
 if v_room is null then return; end if;
 delete from public.watch_members where room_id=v_room and user_id=v_user;
 if not exists(
   select 1 from public.watch_members m
   where m.room_id=v_room and m.last_seen_at>now()-interval '15 minutes'
 ) then
   update public.watch_rooms r set
     position_seconds=least(864000,r.position_seconds+
       case when r.is_playing then greatest(0,extract(epoch from
         (clock_timestamp()-r.playback_updated_at))) else 0 end),
     is_playing=false,
     playback_updated_at=clock_timestamp(),
     revision=r.revision+1
   where r.id=v_room and r.is_playing=true;
 end if;
end;
$function$;

CREATE OR REPLACE FUNCTION private.is_cinema_lobby_call_member()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null
    and private.has_watch_alias()
    and exists (
      select 1 from private.cinema_lobby l
      join public.watch_aliases a on a.user_id=(select auth.uid())
      where l.singleton=1 and (
        (a.persona='Kittu' and l.kittu_uid=a.user_id and l.kittu_seen>now()-interval '15 minutes')
        or (a.persona='Subbu' and l.subbu_uid=a.user_id and l.subbu_seen>now()-interval '15 minutes')
      )
    )
$function$;

CREATE OR REPLACE FUNCTION private.is_watch_member(p_room_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select private.has_watch_alias() and exists(
   select 1 from public.watch_members m
   where m.room_id=p_room_id and m.user_id=(select auth.uid())
     and m.last_seen_at>now()-interval '15 minutes'
 )
$function$;

