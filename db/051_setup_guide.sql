-- 051 설정 안내 (2026-12-04 서정원): 계정마다 아직 안 한 설정을 앱이 단계별로 안내하고, 평일 아침 폰 알림으로 다시 알려 줌
--   앱 쪽: setup.js (항목 목록 ITEMS). 여기 app.setup_items 는 서버가 직접 알 수 있는 것만 같은 이름으로 판단.
--   폰에서만 알 수 있는 것(홈 화면 설치, 즐겨찾기)은 앱이 열릴 때 setup_report 로 보고.
--   개인정보: 설정 항목 이름(영문 id)만 저장. 사번·주소·아이디 같은 값은 여기 안 남김.

create table if not exists public.setup_status (
  member_id uuid primary key references public.profiles(id) on delete cascade,
  device_pending text[] not null default '{}',   -- 마지막으로 앱을 연 기기에서 남은 것 (install, fav)
  na text[] not null default '{}',               -- 본인이 '해당 없음'으로 고른 것: 안내·알림에서 뺌
  updated_at timestamptz not null default now()
);
alter table public.setup_status enable row level security;   -- 직접 읽기·쓰기 없음. 아래 함수로만

create or replace function app.setup_clean(a text[]) returns text[]
language sql immutable as $$
  select coalesce(array(select distinct x from unnest(coalesce(a, '{}')) x where x ~ '^[a-z_]{1,20}$' limit 20), '{}')
$$;

create or replace function public.setup_report(p_device text[], p_na text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not exists (select 1 from public.profiles where id = auth.uid() and active) then return; end if;
  insert into public.setup_status (member_id, device_pending, na, updated_at)
  values (auth.uid(), app.setup_clean(p_device), app.setup_clean(p_na), now())
  on conflict (member_id) do update set device_pending = excluded.device_pending, na = excluded.na, updated_at = now();
end $$;

create or replace function public.setup_get() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('na', to_jsonb(na), 'device', to_jsonb(device_pending)) from public.setup_status where member_id = auth.uid()), '{"na":[],"device":[]}'::jsonb)
$$;
revoke execute on function public.setup_report(text[], text[]), public.setup_get() from public, anon;
grant execute on function public.setup_report(text[], text[]), public.setup_get() to authenticated;

-- 사람 한 명의 남은 설정 (setup.js ITEMS 와 같은 이름·순서). 알림 켜기(push)는 알림이 안 켜진 사람에게 알림을 못 보내니 뺌.
-- 총무 담당(line)은 본인이 못 바꾸니 총무에게는 안 보내고, 운영자에게 lines 로 보냄.
create or replace function app.setup_items(p public.profiles) returns text[]
language sql stable security definer set search_path = public as $$
  with s as (select coalesce((select device_pending from public.setup_status where member_id = p.id), '{}') dev,
                    coalesce((select na from public.setup_status where member_id = p.id), '{}') na),
  sales as (select (p.grade in ('FC', 'ASM', 'SM', 'BM') and not coalesce(p.is_secretary, false)) v),
  items as (
    select 'install' k, 1 o where (select dev from s) @> array['install']
    union all select 'meritz', 2 where (select v from sales) and coalesce(p.meritz_no, '') = ''
    union all select 'cred', 3 where (select v from sales) and not exists (select 1 from public.insurer_logins l where l.member_id = p.id)
    union all select 'car', 4 where (select v from sales) and coalesce(p.car_link, '') = ''
    union all select 'lines', 5 where coalesce(p.is_owner, false) and exists (select 1 from public.profiles c where c.active and c.grade = '스태프' and coalesce(c.can_sync, false) and not coalesce(c.is_secretary, false) and c.staff_line is null)
    union all select 'fav', 6 where (select dev from s) @> array['fav'])
  select coalesce(array(select k from items where not ((select na from s) @> array[k]) order by o), '{}')
$$;

-- 아침 알림용 (daily-notify setup_remind, service_role)
create or replace function public.setup_pending_all() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('member_id', x.id, 'items', to_jsonb(x.items))), '[]'::jsonb)
  from (select p.id, app.setup_items(p) items from public.profiles p where p.active and p.left_at is null) x
  where cardinality(x.items) > 0
$$;
revoke execute on function app.setup_items(public.profiles) from public, anon, authenticated;
revoke execute on function public.setup_pending_all() from public, anon, authenticated;
grant execute on function public.setup_pending_all() to service_role;

-- 평일 08:40 한국(= 전날 23:40 UTC, 일~목): 남은 설정이 있는 사람 폰으로 한 번
select cron.unschedule(jobname) from cron.job where jobname = 'pf_setup_remind';
select cron.schedule('pf_setup_remind', '40 23 * * 0-4', $$select app.call_daily_notify('setup_remind')$$);
