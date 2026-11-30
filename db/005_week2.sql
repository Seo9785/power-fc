-- 005: 계약 프로세스 · 실효/미납 · 3W · 유지율 · 시즌 트래커
-- 기준 (2026-11-30 서정원 확정)
--  · 프로세스: 증권전달·모니터링 각 1주 / 액자 1주 / 기프트·용종키트·혈압혈당·건강검진 기한 없음 (계약자면 진행)
--  · 3W: 1만원 이상 계약이 한 주(화~월)에 3건 → 연속돼야 함. 실효·해지로 그 주가 3건 미만이 되면 다음 주부터 다시 셈
--  · 유지율: 생보, 모집분 = 모집보험료 × 20, 유지분 = 보험료 × 낸 회차(최대 20), 유지율 = 유지분 ÷ 모집분

alter table public.policies add column if not exists status_date date;   -- 실효·해지된 날 (에즈에서 오면)

-- 시즌(썸머·윈터) 기준안도 같은 이벤트 표에 저장
alter table public.award_events drop constraint if exists award_events_kind_check;
alter table public.award_events add constraint award_events_kind_check
  check (kind in ('match', 'convention', 'rate_goal', 'promotion', 'custom', 'season'));

-- ---------------------------------------------------------------- 3W
-- 주별 건수 (본인이 볼 수 있는 사람만)
create or replace function app.weekly_counts(p_member uuid, p_from date, p_to date)
returns table (week date, cnt int)
language sql stable security definer set search_path = public as $$
  select w::date, coalesce((
           select count(*)::int from public.policies x
           where x.recruiter_id = p_member and x.premium >= 10000
             and x.status in ('정상', '미결')
             and x.receipt_date between w::date and w::date + 6), 0)
  from generate_series(app.week_start(p_from), app.week_start(p_to), interval '7 day') w
  where app.can_see(p_member)
$$;

-- 연속 주 수: 이번 주가 이미 3건이면 이번 주부터, 아니면 지난주부터 거꾸로 셈
create or replace function app.three_w(p_member uuid, p_today date default current_date)
returns table (streak int, best int, this_week int, streak_from date)
language plpgsql stable security definer set search_path = public as $$
declare
  r record; s int := 0; b int := 0; run int := 0; started boolean := false; tw int := 0; sf date;
begin
  if not app.can_see(p_member) then return; end if;
  select cnt into tw from app.weekly_counts(p_member, p_today, p_today);
  -- 최장 기록 (2년)
  for r in select * from app.weekly_counts(p_member, p_today - 730, p_today) order by week loop
    if r.cnt >= 3 then run := run + 1; b := greatest(b, run); else run := 0; end if;
  end loop;
  -- 현재 연속
  for r in select * from app.weekly_counts(p_member, p_today - 730, p_today) order by week desc loop
    if not started and r.week = app.week_start(p_today) and r.cnt < 3 then continue; end if;  -- 이번 주는 아직 진행 중
    started := true;
    exit when r.cnt < 3;
    s := s + 1; sf := r.week;
  end loop;
  return query select s, b, coalesce(tw, 0), sf;
end $$;

-- 팀/지점 3W 현황 (볼 수 있는 사람만)
create or replace function app.three_w_board(p_today date default current_date)
returns table (member_id uuid, name text, team text, grade text, streak int, best int, this_week int)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, t.name, p.grade, w.streak, w.best, w.this_week
  from public.profiles p
  left join public.teams t on t.id = p.team_id
  cross join lateral app.three_w(p.id, p_today) w
  where p.active and p.grade <> '스태프' and app.can_see(p.id)
$$;

-- ---------------------------------------------------------------- 유지율 (생보)
create or replace function app.retention(p_member uuid, p_from date default null, p_to date default null)
returns table (policies int, raised bigint, kept bigint, rate numeric)
language sql stable security definer set search_path = public as $$
  select count(*)::int,
         coalesce(sum(x.premium::bigint * 20), 0),
         coalesce(sum(x.premium::bigint * least(coalesce(x.paid_count, 0), 20)), 0),
         case when coalesce(sum(x.premium), 0) = 0 then null
              else round(100.0 * sum(x.premium::bigint * least(coalesce(x.paid_count, 0), 20)) / sum(x.premium::bigint * 20), 1) end
  from public.policies x
  where x.recruiter_id = p_member and x.kind = 'life' and coalesce(x.premium, 0) > 0
    and x.status not in ('철회', '청약철회', '취소', '반송')
    and (p_from is null or coalesce(x.contract_date, x.receipt_date) >= p_from)
    and (p_to   is null or coalesce(x.contract_date, x.receipt_date) <= p_to)
    and app.can_see(p_member)
$$;

grant execute on all functions in schema app to authenticated;

-- ---------------------------------------------------------------- 앱용 (public) 래퍼
create or replace function public.three_w(p_member uuid)
returns table (streak int, best int, this_week int, streak_from date)
language sql stable as $$ select * from app.three_w(p_member) $$;
create or replace function public.three_w_board()
returns table (member_id uuid, name text, team text, grade text, streak int, best int, this_week int)
language sql stable as $$ select * from app.three_w_board() $$;
create or replace function public.weekly_counts(p_member uuid, p_from date, p_to date)
returns table (week date, cnt int)
language sql stable as $$ select * from app.weekly_counts(p_member, p_from, p_to) $$;
create or replace function public.retention(p_member uuid, p_from date default null, p_to date default null)
returns table (policies int, raised bigint, kept bigint, rate numeric)
language sql stable as $$ select * from app.retention(p_member, p_from, p_to) $$;

revoke execute on function public.three_w(uuid), public.three_w_board(), public.weekly_counts(uuid,date,date), public.retention(uuid,date,date) from anon, public;
grant  execute on function public.three_w(uuid), public.three_w_board(), public.weekly_counts(uuid,date,date), public.retention(uuid,date,date) to authenticated;
