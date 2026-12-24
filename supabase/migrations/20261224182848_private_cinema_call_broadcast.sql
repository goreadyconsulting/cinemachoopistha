-- Permit ephemeral call signaling only in active PIN-verified shared watch rooms.
create policy "Watch members can receive call broadcasts" on realtime.messages
for select to authenticated using (
  extension = 'broadcast' and
  case when (select realtime.topic()) ~ '^watch:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  then private.is_watch_member(substr((select realtime.topic()),7)::uuid)
  else false end
);
create policy "Watch members can send call broadcasts" on realtime.messages
for insert to authenticated with check (
  extension = 'broadcast' and
  case when (select realtime.topic()) ~ '^watch:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  then private.is_watch_member(substr((select realtime.topic()),7)::uuid)
  else false end
);
