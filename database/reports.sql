-- Apply once to a dedicated PostgreSQL database. Expose only the RPC to the server.
begin;
create schema if not exists road;
revoke all on schema road from public;
create table road.reports(
 id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('police','incident','camera')),
 lat double precision not null check(lat between -90 and 90),
 lon double precision not null check(lon between -180 and 180),
 heading integer check(heading between 0 and 359),
 expires timestamptz not null
);
create index reports_nearby on road.reports(lat,lon);
create index reports_expiry on road.reports(expires);
create table road.votes(
 report uuid references road.reports on delete cascade,
 actor text not null,
 present boolean not null,
 primary key(report,actor)
);
create table road.throttle(
 bucket text primary key, until_at timestamptz not null, hits int not null
);
create function public.road_reports(action text, x double precision, y double precision,
 category text, direction integer, target uuid, voter text, source_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item road.reports; hits_now int; nearby jsonb;
begin
 if action='cleanup' then
   delete from road.reports where expires<=now();
   delete from road.throttle where until_at<=now();
   return '{"ok":true}';
 end if;
 if action='list' then
   -- The client requests a rounded area and filters actual distances on device.
   select coalesce(jsonb_agg(r),'[]') into nearby from (
     select id,kind,lat,lon,heading,expires from road.reports
     where expires>now() and lat between y-.11 and y+.11 and lon between x-.35 and x+.35
     order by (lat-y)^2+((lon-x)*cos(radians(y)))^2 limit 100
   ) r;
   return nearby;
 end if;
 if action not in ('add','yes','no') or voter is null or source_key is null then raise exception 'invalid request'; end if;
 insert into road.throttle as t values(source_key,now()+interval '1 minute',1)
 on conflict(bucket) do update set hits=case when t.until_at<=now() then 1 else t.hits+1 end,
 until_at=case when t.until_at<=now() then now()+interval '1 minute' else t.until_at end
 returning hits into hits_now;
 if hits_now>20 then return '{"error":"rate"}'; end if;
 -- Serialize simultaneous reports of the same kind before searching for a duplicate.
 if action='add' then perform pg_advisory_xact_lock(hashtext(category)); end if;
 select * into item from road.reports
 where expires>now() and lat between y-.002 and y+.002
 and ((lat-y)^2+((lon-x)*cos(radians(y)))^2)*111320.0^2<=120^2
 and (case when action='add' then kind=category and
   (heading is null or direction is null or cos(radians(heading-direction))>=0.5)
   else id=target end)
 order by (lat-y)^2+((lon-x)*cos(radians(y)))^2 limit 1 for update;
 if not found then
   if action<>'add' then return '{"error":"missing"}'; end if;
   insert into road.reports(kind,lat,lon,heading,expires) values(category,y,x,direction,now()) returning * into item;
 end if;
 insert into road.votes values(item.id,voter,action<>'no') on conflict do nothing;
 if not found then return '{"error":"duplicate"}'; end if;
 if action='no' then
   if (select count(*) from road.votes where report=item.id and not present)>=2 then
     delete from road.reports where id=item.id;
   end if;
 else
   update road.reports set expires=now()+case item.kind when 'incident' then interval '90 minutes'
    when 'camera' then interval '60 minutes' else interval '30 minutes' end where id=item.id;
 end if;
 return '{"ok":true}';
end $$;
revoke all on function public.road_reports from public;
do $$ begin
 if exists(select from pg_roles where rolname='service_role') then
   revoke all on function public.road_reports from anon, authenticated;
   grant execute on function public.road_reports to service_role;
 end if;
end $$;
commit;
