-- 015: 지점장(BM)·총무(스태프)는 팀 소속 없음 — 가입·승인·직급 변경 어느 때든 팀·소속 ASM 자동으로 비움
create or replace function app.clear_team_for_staff() returns trigger
language plpgsql as $$
begin
  if new.grade in ('BM', '스태프') or (new.active is not true and new.requested_grade in ('BM', '스태프')) then
    new.team_id := null; new.asm_id := null;
  end if;
  return new;
end $$;
drop trigger if exists clear_team_for_staff on public.profiles;
create trigger clear_team_for_staff before insert or update on public.profiles
  for each row execute function app.clear_team_for_staff();

update public.profiles set team_id = null, asm_id = null
 where (grade in ('BM', '스태프') or (active is not true and requested_grade in ('BM', '스태프')))
   and (team_id is not null or asm_id is not null);
