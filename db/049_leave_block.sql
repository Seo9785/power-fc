-- 049: 퇴사 처리하면 앱을 아예 못 쓰게 (서정원 2026-12-04)
--  예전: active=false·left_at 만 → 화면은 '사용할 수 없는 계정'이지만 로그인은 되고, 이미 열린 세션의 토큰으로 자기 데이터 일부를 읽을 수 있었음
--  이제: 퇴사·반려(left_at 있음)되는 순간
--   1) 로그인 막기: auth.users.banned_until (로그인·토큰 갱신 모두 거절)
--   2) 열린 세션 끊기: auth.sessions·refresh_tokens 삭제 (폰에 켜 둔 앱도 다음 갱신 때 로그아웃)
--   3) 남은 토큰(최대 1시간)도 서버에서 막기: 모든 표에 RESTRICTIVE 정책 pf_not_left (본인 프로필 한 줄만 읽힘 → '사용할 수 없는 계정' 안내)
--   4) 알림 끊기: push_subs 삭제
--  다시 승인(복직)하면 1)을 풀어 다시 로그인할 수 있음

create or replace function app.not_left() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.profiles where id = auth.uid() and left_at is not null)
$$;
grant execute on function app.not_left() to authenticated;

create or replace function app.tg_leave_block() returns trigger
language plpgsql security definer set search_path = public, auth as $$
begin
  if new.left_at is not null and old.left_at is null then
    delete from public.push_subs where member_id = new.id;
    begin   -- auth 쪽이 실패해도 퇴사 처리 자체는 되게 (RLS pf_not_left가 데이터는 막음)
      update auth.users set banned_until = now() + interval '100 years' where id = new.id;
      delete from auth.refresh_tokens where user_id = new.id::text;
      delete from auth.sessions where user_id = new.id;
    exception when others then raise warning 'leave_block auth: %', sqlerrm;
    end;
  elsif new.left_at is null and old.left_at is not null then
    begin update auth.users set banned_until = null where id = new.id; exception when others then raise warning 'leave_block auth: %', sqlerrm; end;
  end if;
  return new;
end $$;
drop trigger if exists leave_block on public.profiles;
create trigger leave_block after update of left_at on public.profiles for each row execute function app.tg_leave_block();

-- 이미 퇴사·반려된 사람도 지금 바로 막기
update auth.users u set banned_until = now() + interval '100 years' from public.profiles p where p.id = u.id and p.left_at is not null and (u.banned_until is null or u.banned_until < now());
delete from auth.refresh_tokens r using public.profiles p where p.left_at is not null and r.user_id = p.id::text;
delete from auth.sessions s using public.profiles p where p.left_at is not null and s.user_id = p.id;
delete from public.push_subs s using public.profiles p where p.left_at is not null and s.member_id = p.id;

-- 모든 public 표: 퇴사자는 아무것도 못 읽고 못 씀 (profiles는 본인 한 줄 읽기만)
--  ※ 앞으로 새 표를 만들면 아래 do 블록을 다시 실행하거나 같은 정책을 붙일 것
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity loop
    execute format('drop policy if exists pf_not_left on public.%I', t.relname);
    if t.relname = 'profiles' then
      execute 'create policy pf_not_left on public.profiles as restrictive for all to authenticated using (app.not_left() or id = auth.uid()) with check (app.not_left())';
    else
      execute format('create policy pf_not_left on public.%I as restrictive for all to authenticated using (app.not_left()) with check (app.not_left())', t.relname);
    end if;
  end loop;
end $$;
