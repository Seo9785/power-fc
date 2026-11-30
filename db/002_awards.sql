-- =====================================================================
-- 실적 · 시상 (위클리/먼슬리 MVP, 지점 랭킹, 보험사별 표, 맞짱, 진급경쟁전, 컨벤션)
-- 001_schema.sql 다음에 실행합니다.
--
-- 집계 규칙 (2026-11-30 확정)
--  · 생명보험(kind='life')만 · 상태 '정상' + '미결' (철회·반송·취소 등 제외)
--  · 기준일 = 에즈 접수일(receipt_date) · 한 주 = 화요일 ~ 월요일
--  · CMIP = 월보험료 합 · CANP = 에즈 CANP, 0이면 동기화할 때 환산율표로 계산해 넣음(canp_source='rate')
--  · SM 실적 = 같은 팀 전원(SM 포함) 합 · ASM 실적 = 본인 + 산하 FC 합
--  · 랭킹 함수는 이름·팀·건수·금액 합계만 돌려줌 (고객 정보 없음) → FC 누구나 지점 순위를 볼 수 있음
-- =====================================================================

-- 조직 정보(직급·ASM·도입자·위촉일·신입)는 001_schema.sql 의 profiles 에 있음

-- ---------------------------------------------------------------- 계약에 접수일 · CANP 출처
alter table public.policies
  add column receipt_date date,
  add column canp_source  text check (canp_source in ('az', 'rate', 'none'));
create index on public.policies (receipt_date);

-- 보험사 이름 → 표에 쓰는 묶음 이름 (관리자가 고칠 수 있음)
create table public.insurer_groups (
  insurer     text primary key,      -- 에즈에 찍히는 이름 (예: 'KB라이프생명')
  group_name  text not null,         -- 표 머리글 (예: 'KB')
  sort_order  int not null default 99
);
alter table public.insurer_groups enable row level security;
grant select, insert, update, delete on public.insurer_groups to authenticated;
create policy ig_read  on public.insurer_groups for select to authenticated using (app.is_member());
create policy ig_write on public.insurer_groups for all    to authenticated using (app.is_bm()) with check (app.is_bm());

-- ---------------------------------------------------------------- 주차 도우미
-- 화요일 시작 주의 첫날
create or replace function app.week_start(d date) returns date
language sql immutable as $$ select d - ((extract(isodow from d)::int - 2 + 7) % 7) $$;

-- 'N월 M째주' 라벨: 그 주의 가운데 날(금요일)이 속한 달 기준
create or replace function app.week_label(d date) returns text
language sql immutable as $$
  with w as (select app.week_start(d) as s),
       m as (select (s + 3) as mid from w)
  select extract(month from mid)::int || '월 ' ||
         (array['첫째','둘째','셋째','넷째','다섯째'])[ ((extract(day from mid)::int - 1) / 7) + 1 ] || '주'
  from m
$$;

-- ---------------------------------------------------------------- 개인 실적 (기간)
-- 모든 활성 사용자를 0건 포함해서 돌려줌 → 순위표에 0인 사람도 나옴
create or replace function app.perf(p_from date, p_to date)
returns table (member_id uuid, name text, team text, grade text, asm_id uuid, rookie boolean,
               introducer text, cnt int, cmip bigint, canp bigint)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, t.name, p.grade, p.asm_id, p.rookie,
         (select i.name from public.profiles i where i.id = p.introducer_id),
         count(x.id)::int, coalesce(sum(x.premium), 0)::bigint, coalesce(sum(x.canp), 0)::bigint
  from public.profiles p
  left join public.teams t on t.id = p.team_id
  left join public.policies x
         on x.recruiter_id = p.id and x.kind = 'life' and x.status in ('정상', '미결')
        and x.receipt_date between p_from and p_to
  where p.active and p.grade <> '스태프' and app.is_member()
  group by p.id, p.name, t.name, p.grade, p.asm_id, p.rookie, p.introducer_id
$$;

-- 개인 × 보험사 묶음 실적 (보험사별 표)
create or replace function app.perf_by_insurer(p_from date, p_to date)
returns table (member_id uuid, name text, team text, group_name text, cnt int, cmip bigint, canp bigint)
language sql stable security definer set search_path = public as $$
  select x.recruiter_id, p.name, t.name, coalesce(g.group_name, x.insurer), count(*)::int, sum(x.premium)::bigint, sum(x.canp)::bigint
  from public.policies x
  join public.profiles p on p.id = x.recruiter_id and p.active
  left join public.teams t on t.id = p.team_id
  left join public.insurer_groups g on g.insurer = x.insurer
  where x.kind = 'life' and x.status in ('정상', '미결') and x.receipt_date between p_from and p_to and app.is_member()
  group by x.recruiter_id, p.name, t.name, coalesce(g.group_name, x.insurer)
$$;

-- SM(팀) 실적: 팀원수 · 건수 · CMIP · CANP
create or replace function app.perf_team(p_from date, p_to date)
returns table (team text, sm_name text, members int, cnt int, cmip bigint, canp bigint)
language sql stable security definer set search_path = public as $$
  select f.team,
         max(case when f.grade = 'SM' then f.name end),
         count(*)::int, sum(f.cnt)::int, sum(f.cmip)::bigint, sum(f.canp)::bigint
  from app.perf(p_from, p_to) f
  where f.team is not null
  group by f.team
$$;

-- ASM 실적: 본인 + 산하 FC
create or replace function app.perf_asm(p_from date, p_to date)
returns table (asm_id uuid, asm_name text, team text, members int, cnt int, cmip bigint, canp bigint)
language sql stable security definer set search_path = public as $$
  with f as (select * from app.perf(p_from, p_to))
  select a.member_id, a.name, a.team,
         (1 + count(m.member_id))::int,
         (a.cnt + coalesce(sum(m.cnt), 0))::int,
         (a.cmip + coalesce(sum(m.cmip), 0))::bigint,
         (a.canp + coalesce(sum(m.canp), 0))::bigint
  from f a left join f m on m.asm_id = a.member_id
  where a.grade = 'ASM'
  group by a.member_id, a.name, a.team, a.cnt, a.cmip, a.canp
$$;

grant execute on all functions in schema app to authenticated;

-- ---------------------------------------------------------------- 시상 · 이벤트 설정 (관리자가 화면에서 입력)
-- kind:
--  'match'      맞짱      config = {"pairs":[{"a":"한예지","b":"강진수","stake":"건수, CANP 각 5만"}], "tiebreak":"canp"}
--  'convention' 컨벤션    config = {"periods":[{"label":"11,12","from":"2026-11-01","to":"2026-12-31"}], "cmip":3500000, "canp":15500000}
--  'rate_goal'  수당율    config = {"from":"2026-10-01","to":"2026-12-31","goals":[{"label":"100%","canp":20000000},{"label":"90%","canp":15000000}],
--                                   "cmip_goal":3500000, "canp_goal_2m":15500000}
--  'promotion'  진급경쟁전 config = {"or_rate":0.16, "or_goal":10000000, "manual":{"<asm이름>":{"W":"3W 50주","convention":"3회달성","summer":"달성","winter":"달성","retention":"100%"}}}
create table public.award_events (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('match', 'convention', 'rate_goal', 'promotion', 'custom')),
  name        text not null,
  period_from date,
  period_to   date,
  config      jsonb not null default '{}',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table public.award_events enable row level security;
grant select, insert, update, delete on public.award_events to authenticated;
create policy ae_read  on public.award_events for select to authenticated using (app.is_member());
create policy ae_write on public.award_events for all    to authenticated using (app.is_bm()) with check (app.is_bm());
