-- 016: 폰 푸시 알림 + 랭킹 기록(위클리·먼슬리·먼슬리 확정)
--   · 매주 화 12:00  지난주(화~월) 위클리 랭킹 알림
--   · 매월 1일 12:00 지난달 먼슬리 랭킹 알림 (기록 저장)
--   · 매월 15일 12:00 지난달을 다시 계산(반송·철회 반영) → 1일 기록과 비교해 '확정' + 변동 알림
--   FC: 생보 건수·생보 CANP / SM(팀): 팀 생보 건수·팀 CANP  (생보 · 정상+미결 · 접수일 기준, 앱 랭킹과 같음)

-- 폰(브라우저)별 알림 구독 — 본인 것만 보기·등록·삭제
create table if not exists public.push_subs (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  ua         text,
  created_at timestamptz not null default now(),
  last_ok    timestamptz,
  fails      int not null default 0
);
alter table public.push_subs enable row level security;
grant select, insert, update, delete on public.push_subs to authenticated;
drop policy if exists push_own on public.push_subs;
create policy push_own on public.push_subs for all to authenticated
  using (member_id = auth.uid()) with check (member_id = auth.uid() and app.is_member());

-- 알림 서버 설정 (VAPID 키·예약 호출 비밀값) — 정책 없음 = 서버(service role)만 읽음. 값은 서버가 스스로 만들어 넣음
create table if not exists public.push_config (k text primary key, v text not null);
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;
insert into public.push_config(k, v) values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  on conflict (k) do nothing;
create or replace function public.push_public_key() returns text
language sql stable security definer set search_path = public as $$ select v from public.push_config where k = 'vapid_public' $$;
revoke execute on function public.push_public_key() from anon, public;
grant execute on function public.push_public_key() to authenticated;

-- 랭킹 기록
create table if not exists public.rank_snapshots (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('weekly', 'monthly', 'monthly_final')),
  period_from date not null,
  period_to   date not null,
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  unique (kind, period_from)
);
alter table public.rank_snapshots enable row level security;
grant select on public.rank_snapshots to authenticated;
drop policy if exists rank_snap_read on public.rank_snapshots;
create policy rank_snap_read on public.rank_snapshots for select to authenticated using (app.is_member());

-- 랭킹 계산(로그인 없이 서버에서) → {fc:[{id,name,team,grade,cnt,canp}], team:[{team,sm,members,cnt,canp}]}
create or replace function app.rank_board(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  with f as (
    select p.id, p.name, t.name team, p.grade, count(x.id)::int cnt, coalesce(sum(x.canp), 0)::bigint canp
    from public.profiles p
    left join public.teams t on t.id = p.team_id
    left join public.policies x on x.recruiter_id = p.id and x.kind = 'life' and x.status in ('정상', '미결') and x.receipt_date between p_from and p_to
    where p.active and p.grade not in ('스태프', 'BM')
    group by p.id, p.name, t.name, p.grade)
  select jsonb_build_object(
    'fc',   coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'team', team, 'grade', grade, 'cnt', cnt, 'canp', canp) order by canp desc, cnt desc) from f), '[]'),
    'team', coalesce((select jsonb_agg(jsonb_build_object('team', team, 'sm', sm, 'members', members, 'cnt', cnt, 'canp', canp) order by canp desc, cnt desc)
                      from (select team, max(case when grade = 'SM' then name end) sm, count(*)::int members, sum(cnt)::int cnt, sum(canp)::bigint canp
                            from f where team is not null group by team) g), '[]'))
$$;
-- 기록 저장(같은 종류·기간이면 덮어씀) + 직전 비교용 기록 함께 돌려줌 — 서버(service role)만 호출
create or replace function public.rank_snapshot_take(p_kind text, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d jsonb; prev jsonb;
begin
  d := app.rank_board(p_from, p_to);
  if p_kind = 'monthly_final' then
    select data into prev from public.rank_snapshots where kind = 'monthly' and period_from = p_from;
  end if;
  insert into public.rank_snapshots(kind, period_from, period_to, data) values (p_kind, p_from, p_to, d)
    on conflict (kind, period_from) do update set data = excluded.data, period_to = excluded.period_to, created_at = now();
  return jsonb_build_object('data', d, 'prev', prev);
end $$;
revoke execute on function public.rank_snapshot_take(text, date, date) from anon, authenticated, public;
grant execute on function public.rank_snapshot_take(text, date, date) to service_role;

-- 알림 서버(service role) 권한 — 이 프로젝트는 새 테이블에 자동으로 안 붙음
grant select, insert, update on public.push_config to service_role;
grant select, update, delete on public.push_subs to service_role;
grant select, insert, update on public.rank_snapshots to service_role;
grant select on public.profiles, public.teams to service_role;
