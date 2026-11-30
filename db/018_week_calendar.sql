-- 018: 주차 캘린더 (2026~2027) — 위클리는 달과 상관없이 화~월 한 주씩 쭉 이어짐
--   · 주차 번호는 그 주 화요일이 속한 해 기준, 그 해 첫 화요일이 시작인 주가 1주차
--     (2026년 1주차 = 1/6~1/12 … , 2025-12-30~2026-01-05 는 2025년 53주차)
--   · 위클리 랭킹·알림·앱 주 이름이 모두 이 표를 따름
create table if not exists public.week_calendar (
  start_date date primary key,          -- 화요일
  end_date   date not null,             -- 월요일
  year       int  not null,
  week       int  not null,
  label      text not null,             -- 예: 2026년 48주차
  unique (year, week),
  check (extract(isodow from start_date) = 2 and end_date = start_date + 6)
);
insert into public.week_calendar (start_date, end_date, year, week, label)
select d::date, d::date + 6, extract(year from d)::int,
       ((d::date - (make_date(extract(year from d)::int, 1, 1) + ((9 - extract(isodow from make_date(extract(year from d)::int, 1, 1))::int) % 7))) / 7) + 1,
       extract(year from d)::int || '년 ' || (((d::date - (make_date(extract(year from d)::int, 1, 1) + ((9 - extract(isodow from make_date(extract(year from d)::int, 1, 1))::int) % 7))) / 7) + 1) || '주차'
from generate_series('2025-12-30'::date, '2027-12-28'::date, interval '7 days') d
on conflict (start_date) do nothing;

alter table public.week_calendar enable row level security;
grant select on public.week_calendar to authenticated, service_role;
drop policy if exists week_cal_read on public.week_calendar;
create policy week_cal_read on public.week_calendar for select to authenticated using (true);
