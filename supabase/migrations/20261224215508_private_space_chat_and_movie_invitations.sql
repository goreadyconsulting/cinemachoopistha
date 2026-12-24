-- Private space invitation and existing persistent chat, available before playback.
create or replace function private.is_private_space_chat_member(p_room_id uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
 select (select auth.uid()) is not null
   and private.is_cinema_lobby_call_member()
   and exists (select 1 from public.cinema_home h where h.singleton=1 and h.room_id=p_room_id)
$$;
revoke all on function private.is_private_space_chat_member(uuid) from public, anon;
grant execute on function private.is_private_space_chat_member(uuid) to authenticated;
alter policy "Only active PIN verified cinema members read chat" on public.watch_chat_messages
 using (private.is_watch_member(room_id) or private.is_private_space_chat_member(room_id));
CREATE OR REPLACE FUNCTION public.send_cinema_chat(p_room_id uuid, p_message text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user uuid:=auth.uid();
  v_persona text;
  v_body text:=trim(coalesce(p_message,''));
  v_id bigint;
begin
  if v_user is null or not (private.is_watch_member(p_room_id) or private.is_private_space_chat_member(p_room_id)) then
    raise exception 'Open your private space first';
  end if;
  if char_length(v_body) not between 1 and 500 then
    raise exception 'Messages must be between 1 and 500 characters';
  end if;

  -- Serialize writes to avoid burst spam and keep sent message ordering stable.
  perform 1 from public.watch_rooms r where r.id=p_room_id for update;
  if not found then raise exception 'Cinema not found'; end if;

  if exists (
    select 1 from public.watch_chat_messages m
    where m.room_id=p_room_id and m.sender_user_id=v_user
      and m.created_at>clock_timestamp()-interval '1 second'
  ) then
    raise exception 'Please wait a moment before sending again';
  end if;
  select persona into v_persona from public.watch_aliases a where a.user_id=v_user;
  if v_persona is null then raise exception 'PIN verification required'; end if;

  insert into public.watch_chat_messages(room_id,sender_user_id,sender_persona,body)
  values (p_room_id,v_user,v_persona,v_body)
  returning id into v_id;
  return v_id;
end;
$function$
;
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
 if p_action not in ('status','join','heartbeat','propose','vote','leave','invite','accept','decline','cancel','stop') or p_action is null then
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
   if p_action in ('propose','vote','invite','accept') then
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
   if p_action='invite' then
     if (v_persona='Kittu' and l.subbu_pick is not null) or (v_persona='Subbu' and l.kittu_pick is not null) then
       raise exception 'Please respond to your partner’s invitation first';
     end if;
     if not exists(select 1 from storage.objects o where o.bucket_id='cinema-library' and o.name=p_movie and (lower(o.name) like '%.mp4' or lower(o.name) like '%.webm' or lower(o.name) like '%.mkv')) then
       raise exception 'Movie not found in the library';
     end if;
     if v_persona='Kittu' then l.kittu_pick:=p_movie; else l.subbu_pick:=p_movie; end if;
     l.kittu_vote:=null;l.subbu_vote:=null;
   elsif p_action='accept' then
     if (v_persona='Kittu' and l.subbu_pick is distinct from p_movie) or
        (v_persona='Subbu' and l.kittu_pick is distinct from p_movie) then
       raise exception 'This invitation has expired or changed';
     end if;
     if (v_persona='Kittu' and l.subbu_seen<v_now-interval '60 seconds') or
        (v_persona='Subbu' and l.kittu_seen<v_now-interval '60 seconds') then
       raise exception 'Your partner is offline';
     end if;
     if not exists(select 1 from storage.objects o where o.bucket_id='cinema-library' and o.name=p_movie and (lower(o.name) like '%.mp4' or lower(o.name) like '%.webm' or lower(o.name) like '%.mkv')) then
       raise exception 'Movie not found in the library';
     end if;
     l.selected_path:=p_movie;l.kittu_pick:=null;l.subbu_pick:=null;l.kittu_vote:=null;l.subbu_vote:=null;
     select h.room_id into v_room from public.cinema_home h where h.singleton=1;
     if v_room is null then raise exception 'Shared cinema is unavailable'; end if;
     update public.watch_rooms r set library_path=p_movie,video_id=null,position_seconds=0,is_playing=false,playback_updated_at=clock_timestamp(),revision=revision+1 where r.id=v_room;
   elsif p_action='decline' then
     if v_persona='Kittu' then
       if l.subbu_pick is distinct from p_movie then raise exception 'Invitation changed'; end if;
       l.subbu_pick:=null;
     else
       if l.kittu_pick is distinct from p_movie then raise exception 'Invitation changed'; end if;
       l.kittu_pick:=null;
     end if;
     l.kittu_vote:=null;l.subbu_vote:=null;
   elsif p_action='cancel' then
     if v_persona='Kittu' then
       if l.kittu_pick is distinct from p_movie then raise exception 'Invitation changed'; end if;
       l.kittu_pick:=null;
     else
       if l.subbu_pick is distinct from p_movie then raise exception 'Invitation changed'; end if;
       l.subbu_pick:=null;
     end if;
     l.kittu_vote:=null;l.subbu_vote:=null;
   elsif p_action='stop' then
     if l.selected_path is not null then
       select h.room_id into v_room from public.cinema_home h where h.singleton=1;
       update public.watch_rooms r set position_seconds=least(864000,r.position_seconds+
           case when r.is_playing then greatest(0,extract(epoch from (clock_timestamp()-r.playback_updated_at))) else 0 end),
           is_playing=false,playback_updated_at=clock_timestamp(),revision=revision+1 where r.id=v_room;
     end if;
     l.selected_path:=null;l.kittu_pick:=null;l.subbu_pick:=null;l.kittu_vote:=null;l.subbu_vote:=null;
   elsif p_action='propose' then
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
 select h.room_id into v_room from public.cinema_home h where h.singleton=1;
 return jsonb_build_object(
   'joined',v_joined,'phase',v_phase,
   'room_id',v_room,
   'kittu_online',coalesce(l.kittu_uid is not null and l.kittu_seen>v_now-interval '45 seconds',false),
   'subbu_online',coalesce(l.subbu_uid is not null and l.subbu_seen>v_now-interval '45 seconds',false),
   'kittu_here',l.kittu_uid is not null,
   'subbu_here',l.subbu_uid is not null,
   'kittu_pick',l.kittu_pick,'subbu_pick',l.subbu_pick,
   'kittu_vote',l.kittu_vote,'subbu_vote',l.subbu_vote,
   'selected_path',l.selected_path
 );
end;
$function$
;
