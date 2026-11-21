-- Aggregate-only read API. No roster data, RLS policies or write grants change.
begin;
create or replace function schedule_private.monthly_hours(p_station text,p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not coalesce(public.can_manage_station(p_station),false) then
   raise exception 'Keine Berechtigung für diese Station.' using errcode='42501';
 end if;
 if p_month is null or p_month <> date_trunc('month',p_month)::date then
   raise exception 'Bitte einen Monatsanfang angeben.' using errcode='22023';
 end if;
 -- Reuse effective bookings: dated/frozen models, overrides, overnight shifts
 -- and assignment/override deduplication must match the scheduling write path.
 with people as materialized (
   select e.id from public.employees e where e.station_id=p_station
   or exists(select 1 from public.employee_station_access x
     where x.employee_id=e.id and x.station_id=p_station)
 ), bookings as (
   select b.employee_id,b.start_min,b.end_min
   from generate_series(0,extract(day from p_month+interval '1 month'-interval '1 day')::integer-1) n
   cross join lateral schedule_private.bookings(p_month+n) b
   where b.day=p_month+n and b.employee_id in(select id from people)
 ), totals as (
   select p.id,round(coalesce(sum(case when b.start_min is null or b.end_min is null then 0
     when b.end_min<b.start_min then b.end_min+1440-b.start_min
     else b.end_min-b.start_min end),0)/60.0,2) as hours
   from people p left join bookings b on b.employee_id=p.id group by p.id
 ) select coalesce(jsonb_object_agg(id,hours),'{}'::jsonb) into result from totals;
 return result;
end $$;
revoke all on function schedule_private.monthly_hours(text,date) from public,anon,authenticated;
grant usage on schema schedule_private to authenticated;
grant execute on function schedule_private.monthly_hours(text,date) to authenticated;

create or replace function public.schedule_monthly_hours(p_station text,p_month date)
returns jsonb language sql stable security invoker set search_path='' as $$
 select schedule_private.monthly_hours(p_station,p_month);
$$;
revoke all on function public.schedule_monthly_hours(text,date) from public,anon,authenticated;
grant execute on function public.schedule_monthly_hours(text,date) to authenticated;
commit;
