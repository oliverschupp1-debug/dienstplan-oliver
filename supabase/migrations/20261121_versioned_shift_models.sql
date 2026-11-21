-- Versioned models with permanent per-day snapshots. Existing roster rows stay untouched.
begin;
select pg_advisory_xact_lock(20261121,1);
create temporary table model_migration_before on commit drop as select 'assignments' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.assignments t union all select 'day_overrides' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.day_overrides t union all select 'override_shifts' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.override_shifts t union all select 'employees' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.employees t union all select 'employee_station_access' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.employee_station_access t union all select 'employee_absences' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.employee_absences t union all select 'shift_models' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.shift_models t;
create table public.schedule_model_versions (
 id uuid primary key default gen_random_uuid(), version_no bigint generated always as identity,
 station_id text not null references public.stations(id), valid_from date not null,
 model jsonb not null, created_at timestamptz not null default now(), created_by uuid
);
create table public.schedule_day_models (
 station_id text not null references public.stations(id), date date not null, model jsonb not null,
 primary key(station_id,date)
);
alter table public.schedule_model_versions enable row level security;
alter table public.schedule_day_models enable row level security;

create policy model_versions_read on public.schedule_model_versions for select to authenticated using(
 public.current_employee_role()='admin' or public.current_employee_station_id()=station_id
 or exists(select 1 from public.employee_station_access a join public.employees e on e.id=a.employee_id where e.auth_user_id=auth.uid() and a.station_id=schedule_model_versions.station_id));
create policy day_models_read on public.schedule_day_models for select to authenticated using(
 public.current_employee_role()='admin' or public.current_employee_station_id()=station_id
 or exists(select 1 from public.employee_station_access a join public.employees e on e.id=a.employee_id where e.auth_user_id=auth.uid() and a.station_id=schedule_day_models.station_id));
revoke all on public.schedule_model_versions,public.schedule_day_models from public,anon,authenticated;
grant select on public.schedule_model_versions,public.schedule_day_models to authenticated;
insert into public.schedule_model_versions(station_id,valid_from,model) values('seelbach','0001-01-01','{"weekdays": [{"name": "Früh", "start": "05:30", "end": "12:00"}, {"name": "Mittel", "start": "12:00", "end": "17:00"}, {"name": "Spät", "start": "17:00", "end": "21:30"}], "saturday": [{"name": "Früh", "start": "07:30", "end": "12:00"}, {"name": "Mittel", "start": "12:00", "end": "16:30"}, {"name": "Spät", "start": "16:30", "end": "21:30"}, {"name": "Ersatz 1", "start": "", "end": ""}, {"name": "Ersatz 2", "start": "", "end": ""}], "sunday": [{"name": "Früh", "start": "07:30", "end": "12:00"}, {"name": "Mittel", "start": "12:00", "end": "16:30"}, {"name": "Spät", "start": "16:30", "end": "21:30"}, {"name": "Ersatz 1", "start": "", "end": ""}, {"name": "Ersatz 2", "start": "", "end": ""}], "holiday": [{"name": "Früh", "start": "07:30", "end": "12:00"}, {"name": "Mittel", "start": "12:00", "end": "16:30"}, {"name": "Spät", "start": "16:30", "end": "21:30"}, {"name": "Ersatz 1", "start": "", "end": ""}, {"name": "Ersatz 2", "start": "", "end": ""}]}');
insert into public.schedule_model_versions(station_id,valid_from,model) values('lindenberg','0001-01-01','{"weekdays": [{"name": "Früh", "start": "06:15", "end": "12:15"}, {"name": "Früh 2", "start": "08:15", "end": "12:15"}, {"name": "Mittel", "start": "12:00", "end": "17:00"}, {"name": "Spät", "start": "16:45", "end": "21:15"}], "saturday": [{"name": "Früh", "start": "07:45", "end": "14:45"}, {"name": "Spät", "start": "14:30", "end": "21:15"}], "sunday": [{"name": "Früh", "start": "08:45", "end": "14:45"}, {"name": "Spät", "start": "14:30", "end": "21:15"}], "holiday": [{"name": "Früh", "start": "08:45", "end": "14:45"}, {"name": "Spät", "start": "14:30", "end": "21:15"}]}');
insert into public.schedule_model_versions(station_id,valid_from,model) values('wilnsdorf','0001-01-01','{"weekdays": [{"name": "Früh", "start": "06:00", "end": "11:00"}, {"name": "Mittel", "start": "frei", "end": "wählbar"}, {"name": "Spät", "start": "10:00", "end": "18:30"}], "saturday": [{"name": "Früh", "start": "07:30", "end": "12:30"}], "sunday": [], "holiday": []}');

-- One consistent, RLS-filtered read for models and protected days.
create or replace function public.schedule_models_read() returns jsonb
language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'versions',coalesce((select jsonb_agg(to_jsonb(v) order by version_no) from public.schedule_model_versions v),'[]'::jsonb),
 'days',coalesce((select jsonb_agg(to_jsonb(d) order by station_id,date) from public.schedule_day_models d),'[]'::jsonb));
$$;
revoke all on function public.schedule_models_read() from public,anon,authenticated;
grant execute on function public.schedule_models_read() to authenticated;

create or replace function schedule_private.model_for_day(st text,d date) returns jsonb
language sql stable set search_path='' as $$
 select coalesce((select model from public.schedule_day_models where station_id=st and date=d),
 (select model from public.schedule_model_versions where station_id=st and valid_from<=d order by valid_from desc,version_no desc limit 1));
$$;
-- Preserve all previously planned days, including future days, before adding any new version.
insert into public.schedule_day_models(station_id,date,model)
select station_id,date,schedule_private.model_for_day(station_id,date) from
(select station_id,date from public.assignments union select station_id,date from public.day_overrides) days
where station_id is not null;

create or replace function schedule_private.base_times(st text,d date,n text)
returns table(start_time text,end_time text) language sql stable set search_path='' as $$
 select x->>'start',x->>'end' from jsonb_array_elements(schedule_private.model_for_day(st,d) ->
 (case when schedule_private.holiday(d) then 'holiday' when extract(isodow from d)=6 then 'saturday' when extract(isodow from d)=7 then 'sunday' else 'weekdays' end)) x
 where schedule_private.shift_name(x->>'name')=schedule_private.shift_name(n);
$$;
create or replace function schedule_private.freeze_day_model() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(20261121,1);
 insert into public.schedule_day_models(station_id,date,model) values(new.station_id,new.date,schedule_private.model_for_day(new.station_id,new.date)) on conflict do nothing;
 return new;
end $$;
create trigger freeze_assignment_model before insert on public.assignments for each row execute function schedule_private.freeze_day_model();
create trigger freeze_override_model before insert on public.day_overrides for each row execute function schedule_private.freeze_day_model();

create or replace function schedule_private.model_revision(st text) returns text
language sql stable set search_path='' as $$
 select md5(coalesce(jsonb_agg(to_jsonb(v) order by v.version_no)::text,'[]')) from public.schedule_model_versions v where station_id=st;
$$;
create or replace function public.schedule_model_admin(p_station text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.current_employee_role() is distinct from 'admin' then raise exception 'Nur der Admin darf Schichtmodelle verwalten.' using errcode='42501'; end if;
 return jsonb_build_object('revision',schedule_private.model_revision(p_station),
 'versions',coalesce((select jsonb_agg(to_jsonb(v) order by valid_from desc,version_no desc) from public.schedule_model_versions v where station_id=p_station),'[]'::jsonb),
 'protected_days',coalesce((select jsonb_agg(date order by date) from public.schedule_day_models where station_id=p_station),'[]'::jsonb));
end $$;
create or replace function public.schedule_model_save(p_station text,p_valid_from date,p_model jsonb,p_revision text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare k text; s jsonb; m jsonb:='{}'; a jsonb; sm int; em int; protected int;
begin
 if auth.uid() is null or public.current_employee_role() is distinct from 'admin' then raise exception 'Nur der Admin darf Schichtmodelle verwalten.' using errcode='42501'; end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Bitte erneut speichern.' using errcode='40001'; end if;
 perform pg_advisory_xact_lock(20261121,1);
 if p_revision is distinct from schedule_private.model_revision(p_station) then raise exception 'Schichtmodelle wurden inzwischen geändert. Bitte neu laden und prüfen.'; end if;
 if p_valid_from is null or p_valid_from < (now() at time zone 'Europe/Berlin')::date then raise exception 'Neue Modelle dürfen nicht rückwirkend beginnen.'; end if;
 if not exists(select 1 from public.stations where id=p_station) then raise exception 'Unbekannte Station.'; end if;
 if jsonb_typeof(p_model) is distinct from 'object' then raise exception 'Ungültiges Modell.'; end if;
 foreach k in array array['weekdays','saturday','sunday','holiday'] loop
  if jsonb_typeof(p_model->k) is distinct from 'array' then raise exception 'Alle vier Tagesarten sind erforderlich.'; end if;
  if jsonb_array_length(p_model->k)>30 then raise exception 'Zu viele Schichten.'; end if;
  if exists(select 1 from jsonb_array_elements(p_model->k) x group by schedule_private.shift_name(x->>'name') having count(*)>1) then raise exception 'Schichtnamen müssen je Tagesart eindeutig sein.'; end if;
  a:='[]';
  for s in select * from jsonb_array_elements(p_model->k) loop
   if nullif(btrim(s->>'name'),'') is null or length(s->>'name')>80 then raise exception 'Bitte einen Schichtnamen eingeben (maximal 80 Zeichen).'; end if;
   sm:=schedule_private.clock_minutes(s->>'start'); em:=schedule_private.clock_minutes(s->>'end');
   if coalesce(s->>'start','')='' and coalesce(s->>'end','')='' then
    a:=a||jsonb_build_array(jsonb_build_object('name',schedule_private.shift_name(s->>'name'),'start','','end',''));
   else
    if sm is null or em is null or sm=em then raise exception 'Gültige unterschiedliche Start- und Endzeiten erforderlich. Für freie Zeiten beide Felder leeren.'; end if;
    a:=a||jsonb_build_array(jsonb_build_object('name',schedule_private.shift_name(s->>'name'),'start',to_char(make_time(sm/60,sm%60,0),'HH24:MI'),'end',to_char(make_time(em/60,em%60,0),'HH24:MI')));
   end if;
  end loop;
  m:=m||jsonb_build_object(k,a);
 end loop;
 insert into public.schedule_model_versions(station_id,valid_from,model,created_by) values(p_station,p_valid_from,m,auth.uid());
 select count(*) into protected from public.schedule_day_models where station_id=p_station and date>=p_valid_from;
 return jsonb_build_object('status','saved','protected_days',protected);
end $$;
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
 if p_payload->'model' is distinct from schedule_private.model_for_day(p_station,p_date) then raise exception 'Das Schichtmodell wurde inzwischen geändert. Bitte die App neu laden und den Tag erneut prüfen.'; end if;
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

insert into public.schedule_model_versions(station_id,valid_from,model) values('seelbach','2027-01-01','{"weekdays": [{"name": "Früh", "start": "05:30", "end": "13:00"}, {"name": "Mittel", "start": "13:00", "end": "18:00"}, {"name": "Spät", "start": "18:00", "end": "21:30"}], "saturday": [{"name": "Früh", "start": "07:30", "end": "12:00"}, {"name": "Mittel", "start": "12:00", "end": "16:30"}, {"name": "Spät", "start": "16:30", "end": "21:30"}, {"name": "Ersatz 1", "start": "", "end": ""}, {"name": "Ersatz 2", "start": "", "end": ""}], "sunday": [{"name": "Früh", "start": "07:30", "end": "12:00"}, {"name": "Mittel", "start": "12:00", "end": "16:30"}, {"name": "Spät", "start": "16:30", "end": "21:30"}, {"name": "Ersatz 1", "start": "", "end": ""}, {"name": "Ersatz 2", "start": "", "end": ""}], "holiday": [{"name": "Früh", "start": "07:30", "end": "12:00"}, {"name": "Mittel", "start": "12:00", "end": "16:30"}, {"name": "Spät", "start": "16:30", "end": "21:30"}, {"name": "Ersatz 1", "start": "", "end": ""}, {"name": "Ersatz 2", "start": "", "end": ""}]}');

revoke all on all functions in schema schedule_private from public,anon,authenticated;
revoke all on function public.schedule_model_admin(text),public.schedule_model_save(text,date,jsonb,text) from public,anon,authenticated;
grant execute on function public.schedule_model_admin(text),public.schedule_model_save(text,date,jsonb,text) to authenticated;
do $$ begin if exists((select 'assignments' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.assignments t union all select 'day_overrides' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.day_overrides t union all select 'override_shifts' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.override_shifts t union all select 'employees' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.employees t union all select 'employee_station_access' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.employee_station_access t union all select 'employee_absences' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.employee_absences t union all select 'shift_models' as name, count(*) as rows, md5(string_agg(row_to_json(t)::text,'' order by id)) as fingerprint from public.shift_models t) except select * from model_migration_before) then raise exception 'Bestandsdaten wurden verändert; Abbruch.'; end if; end $$;
commit;
