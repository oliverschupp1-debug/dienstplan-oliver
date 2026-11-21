-- Existing production schema inspected 2026-11-21. No roster rows are migrated.
begin;
create schema if not exists schedule_private;
revoke all on schema schedule_private from public, anon, authenticated;

create or replace function schedule_private.clock_minutes(v text) returns integer
language plpgsql immutable set search_path='' as $$
declare s text:=btrim(v); h integer; m integer;
begin
 if s ~ '^\d{1,4}$' then
   if length(s)<=2 then h:=s::integer; m:=0;
   else h:=left(s,length(s)-2)::integer; m:=right(s,2)::integer; end if;
 elsif s ~ '^\d{1,2}:\d{2}(:00(\.0+)?)?$' then
   h:=split_part(s,':',1)::integer; m:=split_part(s,':',2)::integer;
 else return null; end if;
 if h>23 or m>59 then return null; end if;
 return h*60+m;
end $$;
create or replace function schedule_private.shift_name(v text) returns text
language sql immutable set search_path='' as $$
 select regexp_replace(regexp_replace(regexp_replace(btrim(v),'^(Feiertag|Sonntag|Samstag)\s+','','i'),'früh\s*2','Früh 2','i'),'^Mittel\s+frei\s+wählbar','Mittel','i');
$$;
create or replace function schedule_private.holiday(d date) returns boolean
language plpgsql immutable set search_path='' as $$
declare y int:=extract(year from d); a int:=y%19; b int:=y/100; c int:=y%100;
 h int; l int; m int; easter date;
begin
 h:=(19*a+b-b/4-(b-(b+8)/25+1)/3+15)%30;
 l:=(32+2*(b%4)+2*(c/4)-h-c%4)%7;
 m:=(a+11*h+22*l)/451;
 easter:=make_date(y,(h+l-7*m+114)/31,(h+l-7*m+114)%31+1);
 return to_char(d,'MM-DD') in ('01-01','05-01','10-03','12-25','12-26')
   or d in(easter-2,easter+1,easter+39,easter+50,easter+60);
end $$;

-- Frozen mirror of the CURRENT app defaults; deliberately no January 2027 change.
create or replace function schedule_private.base_times(st text,d date,n text)
returns table(start_time text,end_time text) language sql immutable set search_path='' as $$
 select x->>'start',x->>'end' from jsonb_array_elements(
 '{"seelbach":{"weekdays":[{"name":"Früh","start":"05:30","end":"12:00"},{"name":"Mittel","start":"12:00","end":"17:00"},{"name":"Spät","start":"17:00","end":"21:30"}],"saturday":[{"name":"Früh","start":"07:30","end":"12:00"},{"name":"Mittel","start":"12:00","end":"16:30"},{"name":"Spät","start":"16:30","end":"21:30"},{"name":"Ersatz 1","start":"","end":""},{"name":"Ersatz 2","start":"","end":""}],"sunday":[{"name":"Früh","start":"07:30","end":"12:00"},{"name":"Mittel","start":"12:00","end":"16:30"},{"name":"Spät","start":"16:30","end":"21:30"},{"name":"Ersatz 1","start":"","end":""},{"name":"Ersatz 2","start":"","end":""}],"holiday":[{"name":"Früh","start":"07:30","end":"12:00"},{"name":"Mittel","start":"12:00","end":"16:30"},{"name":"Spät","start":"16:30","end":"21:30"},{"name":"Ersatz 1","start":"","end":""},{"name":"Ersatz 2","start":"","end":""}]},"lindenberg":{"weekdays":[{"name":"Früh","start":"06:15","end":"12:15"},{"name":"Früh 2","start":"08:15","end":"12:15"},{"name":"Mittel","start":"12:00","end":"17:00"},{"name":"Spät","start":"16:45","end":"21:15"}],"saturday":[{"name":"Früh","start":"07:45","end":"14:45"},{"name":"Spät","start":"14:30","end":"21:15"}],"sunday":[{"name":"Früh","start":"08:45","end":"14:45"},{"name":"Spät","start":"14:30","end":"21:15"}],"holiday":[{"name":"Früh","start":"08:45","end":"14:45"},{"name":"Spät","start":"14:30","end":"21:15"}]},"wilnsdorf":{"weekdays":[{"name":"Früh","start":"06:00","end":"11:00"},{"name":"Mittel","start":"frei","end":"wählbar"},{"name":"Spät","start":"10:00","end":"18:30"}],"saturday":[{"name":"Früh","start":"07:30","end":"12:30"}],"sunday":[],"holiday":[]}}'::jsonb -> st ->
 (case when schedule_private.holiday(d) then 'holiday' when extract(isodow from d)=6 then 'saturday' when extract(isodow from d)=7 then 'sunday' else 'weekdays' end)) x
 where schedule_private.shift_name(x->>'name')=schedule_private.shift_name(n);
$$;
create or replace function schedule_private.day_state(st text,d date) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
 'days',coalesce((select jsonb_agg(to_jsonb(o) order by o.id) from public.day_overrides o where o.station_id=st and o.date=d),'[]'::jsonb),
 'shifts',coalesce((select jsonb_agg(to_jsonb(s) order by s.id) from public.override_shifts s join public.day_overrides o on o.id=s.override_id where o.station_id=st and o.date=d),'[]'::jsonb),
 'assignments',coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from public.assignments a where a.station_id=st and a.date=d),'[]'::jsonb));
$$;
create or replace function public.schedule_day(p_station text,p_date date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare state jsonb;
begin
 if auth.uid() is null or not coalesce(public.can_manage_station(p_station),false) then raise exception 'Keine Berechtigung für diese Station.' using errcode='42501'; end if;
 state:=schedule_private.day_state(p_station,p_date);
 return state || jsonb_build_object('revision',md5(state::text));
end $$;

-- Read effective bookings across stations only inside the protected write RPC.
create or replace function schedule_private.bookings(d date)
returns table(booking_key text,employee_id uuid,station_id text,day date,shift text,start_min integer,end_min integer)
language sql stable set search_path='' as $$
 with a as (
 select 'a:'||a.id as booking_key,a.employee_id,a.station_id,a.date as day,
 schedule_private.shift_name(a.shift_name) as shift,
 schedule_private.clock_minutes(coalesce(o.start_time,a.override_start_time,b.start_time)) as start_min,
 schedule_private.clock_minutes(coalesce(o.end_time,a.override_end_time,b.end_time)) as end_min
 from public.assignments a
 left join lateral (select s.start_time,s.end_time from public.day_overrides od join public.override_shifts s on s.override_id=od.id
 where od.station_id=a.station_id and od.date=a.date and schedule_private.shift_name(s.name)=schedule_private.shift_name(a.shift_name)
 order by od.id,s.id limit 1) o on true
 left join lateral schedule_private.base_times(a.station_id,a.date,a.shift_name) b on true
 where a.date between d-1 and d+1 and a.employee_id is not null
 ), o as (
 select 'o:'||s.id as booking_key,e.id as employee_id,od.station_id,od.date as day,
 schedule_private.shift_name(s.name) as shift,schedule_private.clock_minutes(s.start_time) as start_min,schedule_private.clock_minutes(s.end_time) as end_min
 from public.day_overrides od join public.override_shifts s on s.override_id=od.id
 join public.employees e on lower(btrim(e.name))=lower(btrim(s.employee))
 and (e.station_id=od.station_id or exists(select 1 from public.employee_station_access x where x.employee_id=e.id and x.station_id=od.station_id))
 where od.date between d-1 and d+1
 ) select * from a union all select * from o where not exists(select 1 from a where a.employee_id=o.employee_id and a.station_id=o.station_id and a.day=o.day and a.shift=o.shift);
$$;

create or replace function public.schedule_write(p_operation text,p_station text,p_date date,p_payload jsonb,p_revision text default null,p_confirmation text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 role_name text; old_state jsonb; before_bookings jsonb; conflicts jsonb; result jsonb; token text;
 row_data jsonb; oid uuid; eid uuid; aid uuid; n integer; start_m integer; end_m integer;
begin
 if auth.uid() is null or not coalesce(public.can_manage_station(p_station),false) then raise exception 'Keine Berechtigung für diese Station.' using errcode='42501'; end if;
 role_name:=public.current_employee_role();
 if current_setting('transaction_isolation') <> 'read committed' then raise exception 'Bitte erneut speichern.' using errcode='40001'; end if;
 -- One short global transaction lock also covers time changes, deletes and overnight shifts.
 perform pg_advisory_xact_lock(20261121,1);
 old_state:=schedule_private.day_state(p_station,p_date);
 if p_operation='override' and (p_revision is null or p_revision<>md5(old_state::text)) then
   return jsonb_build_object('status','stale','message','Der Tag wurde inzwischen geändert. Bitte schließen, neu öffnen und Änderungen erneut prüfen.');
 end if;
 select coalesce(jsonb_agg(to_jsonb(b)),'[]'::jsonb) into before_bookings from schedule_private.bookings(p_date) b;
 begin
 if p_operation='assign' then
   eid:=(p_payload->>'employee_id')::uuid;
   if not exists(select 1 from public.employees e where e.id=eid and (e.station_id=p_station or exists(select 1 from public.employee_station_access x where x.employee_id=e.id and x.station_id=p_station))) then
     raise exception 'Mitarbeiter ist für diese Station nicht freigegeben.' using errcode='42501';
   end if;
   if exists(select 1 from public.employee_absences a where a.employee_id=eid and p_date between a.start_date and a.end_date) then raise exception 'Mitarbeiter ist an diesem Tag als abwesend eingetragen.'; end if;
   if exists(select 1 from schedule_private.bookings(p_date) b where b.day=p_date and b.station_id=p_station and b.employee_id=eid and b.shift=schedule_private.shift_name(p_payload->>'shift_name')) then
     return jsonb_build_object('status','duplicate','message','Mitarbeiter ist bereits in dieser Schicht eingeplant.');
   end if;
   if not exists(select 1 from schedule_private.base_times(p_station,p_date,p_payload->>'shift_name')) and not exists(select 1 from public.override_shifts s join public.day_overrides d on d.id=s.override_id where d.station_id=p_station and d.date=p_date and schedule_private.shift_name(s.name)=schedule_private.shift_name(p_payload->>'shift_name')) then raise exception 'Unbekannte Schicht. Bitte Plan neu laden.'; end if;
   insert into public.assignments(station_id,date,shift_name,employee_id) values(p_station,p_date,schedule_private.shift_name(p_payload->>'shift_name'),eid) returning id into aid;
 elsif p_operation='remove' then
   delete from public.assignments where id=(p_payload->>'id')::uuid and station_id=p_station and date=p_date returning id into aid;
   if aid is null then return jsonb_build_object('status','stale','message','Eintrag nicht mehr vorhanden. Bitte Plan neu laden.'); end if;
 elsif p_operation='override' then
   if jsonb_typeof(p_payload->'shifts') is distinct from 'array' then raise exception 'Ungültige Schichten.'; end if;
   if jsonb_array_length(p_payload->'shifts')>50 then raise exception 'Zu viele Schichten.'; end if;
   if exists(select 1 from jsonb_array_elements(p_payload->'shifts') s group by schedule_private.shift_name(s->>'name') having count(*)>1) then raise exception 'Bitte jeder Schicht einen eindeutigen Namen geben.'; end if;
   for row_data in select * from jsonb_array_elements(p_payload->'shifts') loop
     start_m:=schedule_private.clock_minutes(row_data->>'start_time'); end_m:=schedule_private.clock_minutes(row_data->>'end_time');
     if start_m is null or end_m is null or start_m=end_m or nullif(btrim(row_data->>'name'),'') is null then raise exception 'Bitte gültige Start- und Endzeiten und einen Schichtnamen eingeben.'; end if;
     if nullif(btrim(row_data->>'employee'),'') is not null then
       select count(*),min(e.id::text)::uuid into n,eid from public.employees e where lower(btrim(e.name))=lower(btrim(row_data->>'employee')) and (e.station_id=p_station or exists(select 1 from public.employee_station_access x where x.employee_id=e.id and x.station_id=p_station));
       if n<>1 then raise exception 'Mitarbeitername nicht eindeutig oder für diese Station nicht freigegeben.'; end if;
       if exists(select 1 from public.employee_absences a where a.employee_id=eid and p_date between a.start_date and a.end_date) then raise exception 'Mitarbeiter ist an diesem Tag als abwesend eingetragen.'; end if;
     end if;
   end loop;
   -- Atomic replacement: any later error restores both parent and child rows.
   delete from public.day_overrides where station_id=p_station and date=p_date;
   if jsonb_array_length(p_payload->'shifts')>0 or nullif(btrim(p_payload->>'note'),'') is not null then
     insert into public.day_overrides(station_id,date,note) values(p_station,p_date,coalesce(p_payload->>'note','')) returning id into oid;
     insert into public.override_shifts(override_id,name,start_time,end_time,employee)
     select oid,schedule_private.shift_name(s->>'name'),
       to_char(make_time(schedule_private.clock_minutes(s->>'start_time')/60,schedule_private.clock_minutes(s->>'start_time')%60,0),'HH24:MI'),
       to_char(make_time(schedule_private.clock_minutes(s->>'end_time')/60,schedule_private.clock_minutes(s->>'end_time')%60,0),'HH24:MI'),nullif(btrim(s->>'employee'),'')
     from jsonb_array_elements(p_payload->'shifts') s;
   end if;
 else raise exception 'Unbekannter Speichervorgang.'; end if;

 -- Compare semantic bookings, not regenerated override IDs, so a note-only edit
 -- does not require re-approval of pre-existing deliberate double shifts.
 with bookings as (select b.*,b.day+make_interval(mins=>b.start_min) as starts,
   b.day+make_interval(mins=>b.end_min+case when b.end_min<b.start_min then 1440 else 0 end) as ends
   from schedule_private.bookings(p_date) b), changed as (
   select b.* from bookings b where b.station_id=p_station and b.day=p_date
   and not exists(select 1 from jsonb_array_elements(before_bookings) old where
     old-'booking_key'=to_jsonb(b)-'booking_key'-'starts'-'ends')
 ), pairs as (
 select distinct a.employee_id,a.station_id as new_station,a.day as new_day,a.shift as new_shift,a.start_min as new_start,a.end_min as new_end,
 b.station_id,b.day,b.shift,b.start_min,b.end_min,
 (a.start_min is null or a.end_min is null or b.start_min is null or b.end_min is null or (a.starts<b.ends and b.starts<a.ends)) as overlap
 from changed a join bookings b on b.employee_id=a.employee_id and b.booking_key<>a.booking_key
 where a.day=b.day or (a.starts<b.ends and b.starts<a.ends)
 ) select coalesce(jsonb_agg(jsonb_build_object('employee',e.name,'station',s.name,'station_id',p.station_id,'date',p.day,'shift',p.shift,
 'start',p.start_min,'end',p.end_min,'new_shift',p.new_shift,'new_start',p.new_start,'new_end',p.new_end,'overlap',p.overlap,
 'admin_required',(p.overlap or p.station_id<>p_station)) order by p.employee_id,p.station_id,p.day,p.shift,p.new_shift),'[]'::jsonb)
 into conflicts from pairs p join public.employees e on e.id=p.employee_id join public.stations s on s.id=p.station_id;

 if jsonb_array_length(conflicts)>0 then
   token:=md5(auth.uid()::text||p_operation||p_station||p_date::text||p_payload::text||conflicts::text);
   if role_name<>'admin' and exists(select 1 from jsonb_array_elements(conflicts) c where (c->>'admin_required')::boolean) then
     result:=jsonb_build_object('status','blocked','conflicts',conflicts,'message','Stationsübergreifende oder zeitlich überlappende Mehrfachbelegung: Bitte Rücksprache halten. Nur der Admin darf diese Ausnahme bestätigen.');
     raise exception using errcode='PZ001',message='preview';
   elsif p_confirmation is distinct from token then
     result:=jsonb_build_object('status','confirm','conflicts',conflicts,'confirmation',token);
     raise exception using errcode='PZ001',message='preview';
   end if;
 end if;
 result:=jsonb_build_object('status','saved','id',aid);
 exception when sqlstate 'PZ001' then null; -- Rolls back the preview, retains result.
 end;
 return result;
end $$;

-- These are the only authenticated scheduling write paths. Older app versions
-- receive an explicit permission error rather than bypassing conflict checks.
revoke insert,update,delete,truncate on public.assignments,public.day_overrides,public.override_shifts from public,anon,authenticated;
revoke all on all functions in schema schedule_private from public,anon,authenticated;
revoke all on function public.schedule_day(text,date) from public,anon,authenticated;
revoke all on function public.schedule_write(text,text,date,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.schedule_day(text,date) to authenticated;
grant execute on function public.schedule_write(text,text,date,jsonb,text,text) to authenticated;

-- Prevent existing employee-editor policies from being used to self-promote.
create or replace function schedule_private.protect_identity() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and public.current_employee_role() is distinct from 'admin' then
   if TG_OP='INSERT' then
     if coalesce(new.role,'employee')<>'employee' or new.auth_user_id is not null then raise exception 'Nur der Admin darf Rollen oder Benutzerzuordnungen setzen.' using errcode='42501'; end if;
   elsif TG_OP='UPDATE' then
     if new.role is distinct from old.role or new.auth_user_id is distinct from old.auth_user_id or new.station_id is distinct from old.station_id or new.id is distinct from old.id then raise exception 'Nur der Admin darf Rollen oder Stationszuordnungen ändern.' using errcode='42501'; end if;
   elsif old.auth_user_id is not null then raise exception 'Nur der Admin darf Benutzerkonten entfernen.' using errcode='42501'; end if;
 end if;
 if TG_OP='DELETE' then return old; end if;
 return new;
end $$;
create trigger schedule_protect_identity before insert or update or delete on public.employees for each row execute function schedule_private.protect_identity();
revoke all on function schedule_private.protect_identity() from public,anon,authenticated;
commit;
