-- 007: 3W는 지점 랭킹처럼 지점원 누구나 볼 수 있게 (주별 건수는 이미 랭킹으로 공개되는 수준)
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
  where app.is_member()
$$;

-- 연속 주 수: 이번 주가 이미 3건이면 이번 주부터, 아니면 지난주부터 거꾸로 셈
create or replace function app.three_w(p_member uuid, p_today date default current_date)
returns table (streak int, best int, this_week int, streak_from date)
language plpgsql stable security definer set search_path = public as $$
declare
  r record; s int := 0; b int := 0; run int := 0; started boolean := false; tw int := 0; sf date;
begin
  if not app.is_member() then return; end if;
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
  where p.active and p.grade <> '스태프' and app.is_member()
$$;

