-- 004 (실서버 적용 완료 2026-11-30): 가입 화면용 팀 목록은 비로그인도 보기 + 앱용 랭킹 함수(public)
grant select on public.teams to anon;
create policy teams_anon_read on public.teams for select to anon using (true);
create or replace function public.perf(p_from date, p_to date)
returns table (member_id uuid, name text, team text, grade text, asm_id uuid, rookie boolean, introducer text, cnt int, cmip bigint, canp bigint)
language sql stable as $$ select * from app.perf(p_from, p_to) $$;
create or replace function public.perf_team(p_from date, p_to date)
returns table (team text, sm_name text, members int, cnt int, cmip bigint, canp bigint)
language sql stable as $$ select * from app.perf_team(p_from, p_to) $$;
create or replace function public.perf_asm(p_from date, p_to date)
returns table (asm_id uuid, asm_name text, team text, members int, cnt int, cmip bigint, canp bigint)
language sql stable as $$ select * from app.perf_asm(p_from, p_to) $$;
create or replace function public.perf_by_insurer(p_from date, p_to date)
returns table (member_id uuid, name text, team text, group_name text, cnt int, cmip bigint, canp bigint)
language sql stable as $$ select * from app.perf_by_insurer(p_from, p_to) $$;
revoke execute on function public.perf(date,date), public.perf_team(date,date), public.perf_asm(date,date), public.perf_by_insurer(date,date) from anon, public;
grant execute on function public.perf(date,date), public.perf_team(date,date), public.perf_asm(date,date), public.perf_by_insurer(date,date) to authenticated;
