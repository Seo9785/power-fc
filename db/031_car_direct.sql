-- 031: 다이렉트 자동차보험 — FC별 고유 주소 등록 · 고객 안내 보내기 · 자동차 갱신 다가오는 고객
alter table public.profiles add column if not exists car_link text;
alter table public.profiles drop constraint if exists profiles_car_link_chk;
alter table public.profiles add constraint profiles_car_link_chk
  check (car_link is null or car_link ~ '^https://azm\.kr/[A-Za-z0-9_-]{2,40}$');

-- 보낸 기록
create table if not exists public.car_sends (
  id          uuid primary key default gen_random_uuid(),
  member_id   uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  policy_id   uuid references public.policies(id) on delete set null,
  customer    text,
  sent_at     timestamptz not null default now()
);
create index if not exists car_sends_member on public.car_sends (member_id, sent_at desc);
alter table public.car_sends enable row level security;
grant select, insert, delete on public.car_sends to authenticated;
drop policy if exists car_sends_read on public.car_sends;
create policy car_sends_read on public.car_sends for select to authenticated using (app.can_see(member_id));
drop policy if exists car_sends_ins on public.car_sends;
create policy car_sends_ins on public.car_sends for insert to authenticated
  with check (member_id = auth.uid() and app.is_member());
drop policy if exists car_sends_del on public.car_sends;
create policy car_sends_del on public.car_sends for delete to authenticated using (member_id = auth.uid());

-- 자동차 갱신 다가오는 고객: 고객(계약자)별 가장 최근 자동차 계약의 1년 주기 갱신일 기준
--   보는 사람 권한(RLS) 그대로 적용 (security invoker)
create or replace function public.car_due(p_member uuid, p_days int default 35)
returns table (policy_id uuid, customer text, insurer text, product text, last_contract date, renew_on date, days_left int, last_sent timestamptz)
language sql stable security invoker set search_path = public as $$
  with a as (
    select distinct on (regexp_replace(coalesce(p.contractor_name, ''), '\s', '', 'g'))
           p.id, p.contractor_name, p.insurer, p.product, p.contract_date
    from public.policies p
    where p.kind = 'auto' and coalesce(p.recruiter_id, p.owner_id) = p_member
      and p.contract_date is not null and p.contract_date >= current_date - interval '3 years'
      and coalesce(p.status, '') not in ('철회', '취소', '반송')
      and coalesce(p.contractor_name, '') <> ''
    order by regexp_replace(coalesce(p.contractor_name, ''), '\s', '', 'g'), p.contract_date desc
  ), r as (
    select a.*, (a.contract_date + ((extract(year from age(current_date - 1, a.contract_date))::int + 1) * interval '1 year'))::date as nxt
    from a
  )
  select r.id, r.contractor_name, r.insurer, r.product, r.contract_date, r.nxt, (r.nxt - current_date)::int,
         (select max(s.sent_at) from public.car_sends s where s.member_id = p_member
            and (s.policy_id = r.id or regexp_replace(coalesce(s.customer, ''), '\s', '', 'g') = regexp_replace(r.contractor_name, '\s', '', 'g')))
  from r
  where r.nxt - current_date between 0 and p_days
  order by r.nxt;
$$;
grant execute on function public.car_due(uuid, int) to authenticated;

-- 패치노트
insert into public.notices (kind, version, title, body, audience)
select 'patch', 'v5.3', '다이렉트 자동차보험 안내',
'NEW 내 정보에 에즈 다이렉트 자동차보험 내 주소(azm.kr/…)를 한 번만 등록하세요
NEW 도구 › 자동차보험 안내: 고객 이름만 넣고 카톡·문자로 바로 보내기 (내 주소가 그대로 담겨 수수료는 나에게)
NEW 홈 › 오늘: 자동차보험 갱신 35일 안 고객이 뜨고, 버튼 한 번으로 안내
UP 갤럭시 홈 화면 앱에서 알림 허용 창이 안 뜨면 크롬으로 안내', 'all'
where not exists (select 1 from public.notices where kind = 'patch' and version = 'v5.3');
