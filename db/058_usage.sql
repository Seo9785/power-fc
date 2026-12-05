-- 058: 기능별 사용 현황 (서정원 2026-12-05, 오픈베타 동안 안 쓰는 기능을 숫자로 골라내기)
--  · 화면·도구를 열 때 '하루·사람·기능'마다 횟수만 +1. 고객 이름·내용은 남기지 않음
--  · 보는 사람: 운영자·지점장(usage_board). 180일 지난 기록은 자동으로 지움
create table if not exists public.usage_daily (
  day       date not null default app.kst_today(),
  member_id uuid not null references public.profiles(id) on delete cascade,
  feature   text not null check (length(feature) between 1 and 40 and feature ~ '^[a-z0-9_:.-]+$'),
  n         int  not null default 1,
  primary key (day, member_id, feature)
);
alter table public.usage_daily enable row level security;
revoke all on public.usage_daily from public, anon, authenticated;   -- 직접 읽기·쓰기 없음 (아래 함수로만)

create or replace function public.usage_hit(p_feature text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.is_member() then return; end if;
  insert into public.usage_daily as u (day, member_id, feature) values (app.kst_today(), auth.uid(), left(p_feature, 40))
  on conflict (day, member_id, feature) do update set n = least(u.n + 1, 500);
  if random() < 0.01 then delete from public.usage_daily where day < app.kst_today() - 180; end if;
end $$;
revoke execute on function public.usage_hit(text) from public, anon;
grant execute on function public.usage_hit(text) to authenticated;

-- 기간 안 기능별: 쓴 사람 수 · 횟수 · 마지막 날 (+ 그 기간 앱을 연 사람 수는 feature='app')
create or replace function public.usage_board(p_from date, p_to date)
returns table (feature text, users int, hits int, last_day date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app.is_bm() then raise exception '운영자·지점장만 볼 수 있어요'; end if;
  return query
    select u.feature, count(distinct u.member_id)::int, sum(u.n)::int, max(u.day)
      from public.usage_daily u where u.day between p_from and p_to
     group by u.feature order by 2 desc, 3 desc;
end $$;
revoke execute on function public.usage_board(date, date) from public, anon;
grant execute on function public.usage_board(date, date) to authenticated;
