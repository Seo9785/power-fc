-- 019: 3W 주 기준 = 월요일~일요일 (위클리 랭킹은 그대로 화~월)
--   · 1만원 이상 생보·손보 계약(정상·미결) 주 3건, 연속 주 수
--   · '오늘'은 한국시간 기준 (서버 기본 시간은 UTC라 월요일 새벽이 일요일로 잡히던 것 수정)
create or replace function app.week_start_3w(d date) returns date
language sql immutable as $$ select d - (extract(isodow from d)::int - 1) $$;   -- 그 주 월요일
create or replace function app.kst_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Seoul')::date $$;

create or replace function app.weekly_counts(p_member uuid, p_from date, p_to date)
returns table (week date, cnt int)
language sql stable security definer set search_path = public as $$
  select w::date, coalesce((
           select count(*)::int from public.policies x
           where x.recruiter_id = p_member and x.premium >= 10000
             and x.status in ('정상', '미결')
             and x.receipt_date between w::date and w::date + 6), 0)
  from generate_series(app.week_start_3w(p_from), app.week_start_3w(p_to), interval '7 day') w
  where app.is_member()
$$;

create or replace function app.three_w(p_member uuid, p_today date default null)
returns table (streak int, best int, this_week int, streak_from date)
language plpgsql stable security definer set search_path = public as $$
declare
  r record; s int := 0; b int := 0; run int := 0; started boolean := false; tw int := 0; sf date;
  td date := coalesce(p_today, app.kst_today());
begin
  if not app.is_member() then return; end if;
  select cnt into tw from app.weekly_counts(p_member, td, td);
  for r in select * from app.weekly_counts(p_member, td - 730, td) order by week loop      -- 최장 기록 (2년)
    if r.cnt >= 3 then run := run + 1; b := greatest(b, run); else run := 0; end if;
  end loop;
  for r in select * from app.weekly_counts(p_member, td - 730, td) order by week desc loop -- 현재 연속
    if not started and r.week = app.week_start_3w(td) and r.cnt < 3 then continue; end if;   -- 이번 주는 아직 진행 중
    started := true;
    exit when r.cnt < 3;
    s := s + 1; sf := r.week;
  end loop;
  return query select s, b, coalesce(tw, 0), sf;
end $$;

create or replace function app.three_w_board(p_today date default null)
returns table (member_id uuid, name text, team text, grade text, streak int, best int, this_week int)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, t.name, p.grade, w.streak, w.best, w.this_week
  from public.profiles p
  left join public.teams t on t.id = p.team_id
  cross join lateral app.three_w(p.id, coalesce(p_today, app.kst_today())) w
  where p.active and p.grade not in ('스태프', 'BM') and app.is_member()
$$;
