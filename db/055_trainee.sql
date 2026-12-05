-- 055: 교육생 (위촉 전) 직급 + FC 전환 (서정원 결정 2026-12-05)
--  · 위촉 전 교육생도 앱에 가입. 사번이 아직 없어서 '휴대폰 번호'가 로그인 아이디(emp_no)
--  · 직급 '교육생': 앱에서는 교육생 트랙(오늘 할 일)만 보임
--  · 가입 승인은 그 팀 SM(FC 신청과 같은 규칙), 운영자·BM도 가능
--  · 위촉돼서 사번이 나오면 본인이 'FC 전환 신청'(사번·메리츠 사번 입력) → 그 팀 SM이 전환 승인
--    승인하면 로그인 아이디가 사번으로 바뀌고(비밀번호는 그대로), 직급 FC·위촉일 오늘·신입 지정
--  · 오늘 할 일 진행(member_settings 'trainee_done')·SM이 얹는 할 일('trainee_extra')은 기존 member_settings 규칙 그대로

-- ---------------------------------------------------------------- 1) 직급 값
do $$ declare c text; begin
  for c in select conname from pg_constraint
    where conrelid = 'public.profiles'::regclass and contype = 'c'
      and (pg_get_constraintdef(oid) ilike '%grade%' ) loop
    execute format('alter table public.profiles drop constraint %I', c);
  end loop;
end $$;
alter table public.profiles add constraint profiles_grade_check
  check (grade in ('BM', 'SM', 'ASM', 'FC', '스태프', '교육생'));
alter table public.profiles add constraint profiles_requested_grade_check
  check (requested_grade in ('FC', 'SM', 'BM', '스태프', '비서', '교육생'));

-- FC 전환 신청 칸 (본인이 넣고, SM이 승인·반려하면 비워짐)
alter table public.profiles add column if not exists convert_emp_no text;
alter table public.profiles add column if not exists convert_meritz_no text;
alter table public.profiles add column if not exists convert_at timestamptz;

-- ---------------------------------------------------------------- 2) 가입 승인: 교육생 신청도 그 팀 SM이 승인
create or replace function app.guard_profile_approve() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or app.is_owner() then return new; end if;
  if new.active and not old.active and coalesce(old.requested_grade, 'FC') not in ('FC', '교육생') then
    raise exception 'SM·지점장·총무·비서 가입은 운영자(서정원)만 승인할 수 있어요';
  end if;
  if new.requested_grade is distinct from old.requested_grade then
    raise exception '신청 직급은 바꿀 수 없어요. 잘못 골랐으면 운영자에게 말해 주세요';
  end if;
  return new;
end $$;

-- 승인되는 순간 직급을 '교육생'으로 (가입 때는 guard_profile_insert 가 'FC'로 둠)
create or replace function app.tg_trainee_approve() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.active and not old.active and old.approved_at is null and old.requested_grade = '교육생' then
    new.grade := '교육생'; new.rookie := false;
  end if;
  return new;
end $$;
drop trigger if exists zz_trainee_approve on public.profiles;
create trigger zz_trainee_approve before update on public.profiles for each row execute function app.tg_trainee_approve();

-- ---------------------------------------------------------------- 3) 직급 변경 규칙에 '교육생 → FC 전환 함수' 통로 추가
--  001 guard_profile 과 같고, 맨 앞에 전환 함수(trainee_convert)가 켠 표시가 있으면 통과만 더함.
--  이 표시는 아래 함수 안에서만 그 거래(transaction) 동안 켜짐. 앱(PostgREST)에서는 set_config 를 부를 수 없음
create or replace function app.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if current_setting('app.trainee_convert', true) = 'on' then return new; end if;
  if app.is_owner() then return new; end if;
  if new.is_owner is distinct from old.is_owner or new.can_sync is distinct from old.can_sync
     or new.emp_no is distinct from old.emp_no then
    raise exception '운영자·동기화 권한 지정, 사원번호 변경은 운영자만 할 수 있어요';
  end if;
  if new.team_id is distinct from old.team_id and not app.is_bm()
     and not (old.active = false and old.approved_at is null and old.id = auth.uid()) then
    raise exception '팀 이동은 BM 이상만 할 수 있어요';
  end if;
  if new.grade is distinct from old.grade and not app.is_bm() and not (
       app.can_manage(old.id) and old.id <> auth.uid()
       and old.grade in ('FC', 'ASM') and new.grade in ('FC', 'ASM')) then
    raise exception '직급 변경: SM은 자기 팀원의 FC·ASM만 바꿀 수 있어요';
  end if;
  if (new.active is distinct from old.active or new.left_at is distinct from old.left_at
      or new.asm_id is distinct from old.asm_id or new.introducer_id is distinct from old.introducer_id
      or new.appointed_at is distinct from old.appointed_at or new.rookie is distinct from old.rookie
      or new.az_name is distinct from old.az_name)
     and not (app.can_manage(old.id) and old.id <> auth.uid()) and not app.is_bm() then
    raise exception '승인·퇴사·소속 정보는 그 팀 SM이나 BM이 바꿀 수 있어요';
  end if;
  if new.active and not old.active and new.approved_at is null then
    new.approved_at := now(); new.approved_by := auth.uid();
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- 4) FC 전환 신청 칸: 본인(교육생)만 넣고, 비우기는 본인·SM
create or replace function app.tg_trainee_convert_req() returns trigger
language plpgsql security definer set search_path = public as $$
declare e text;
begin
  if auth.uid() is null or current_setting('app.trainee_convert', true) = 'on' then return new; end if;
  if new.convert_emp_no is not distinct from old.convert_emp_no and new.convert_meritz_no is not distinct from old.convert_meritz_no then return new; end if;
  if new.convert_emp_no is null then new.convert_meritz_no := null; new.convert_at := null; return new; end if;   -- 취소·반려
  if old.id <> auth.uid() or old.grade <> '교육생' or not old.active then
    raise exception 'FC 전환 신청은 교육생 본인만 할 수 있어요';
  end if;
  e := lower(regexp_replace(trim(new.convert_emp_no), '[^0-9A-Za-z]', '', 'g'));
  if e !~ '^[0-9a-z]{4,20}$' then raise exception '사번은 숫자·영문 4~20자로 넣어 주세요'; end if;
  if exists (select 1 from public.profiles p where p.id <> old.id and lower(p.emp_no) = e) then
    raise exception '이미 다른 사람이 쓰는 사번이에요. 확인해 주세요';
  end if;
  new.convert_emp_no := e;
  new.convert_meritz_no := nullif(trim(coalesce(new.convert_meritz_no, '')), '');
  if new.convert_meritz_no is not null and exists (select 1 from public.profiles p where p.id <> old.id and p.left_at is null and p.meritz_no = new.convert_meritz_no) then
    raise exception '이미 다른 사람이 쓰는 메리츠 사번이에요. 확인해 주세요';
  end if;
  new.convert_at := now();
  return new;
end $$;
drop trigger if exists zz_trainee_convert_req on public.profiles;
create trigger zz_trainee_convert_req before update on public.profiles for each row execute function app.tg_trainee_convert_req();

-- ---------------------------------------------------------------- 5) 전환 승인·반려 (그 팀 SM · BM · 운영자)
create or replace function public.trainee_convert(p_member uuid, p_ok boolean) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); p public.profiles; e text; mail text;
begin
  select * into p from public.profiles where id = p_member for update;
  if p.id is null then raise exception '사람을 찾을 수 없어요'; end if;
  if p_member = me or not (app.can_manage(p_member) or app.is_bm() or app.is_owner()) then
    raise exception 'FC 전환 승인은 그 팀 SM만 할 수 있어요';
  end if;
  if p.grade <> '교육생' then raise exception '교육생이 아니에요'; end if;
  if p.convert_emp_no is null then raise exception 'FC 전환 신청이 없어요'; end if;
  if not p_ok then
    update public.profiles set convert_emp_no = null, convert_meritz_no = null, convert_at = null where id = p_member;
    return 'rejected';
  end if;
  e := p.convert_emp_no; mail := e || '@powerfc.app';
  if exists (select 1 from public.profiles x where x.id <> p_member and lower(x.emp_no) = e)
     or exists (select 1 from auth.users u where u.id <> p_member and lower(u.email) = mail) then
    raise exception '이미 다른 사람이 쓰는 사번이에요. 교육생에게 다시 확인해 달라고 해 주세요';
  end if;
  -- 로그인 아이디(사번@powerfc.app) 바꾸기 — 비밀번호는 그대로
  update auth.users set email = mail, updated_at = now() where id = p_member;
  update auth.identities set identity_data = coalesce(identity_data, '{}'::jsonb) || jsonb_build_object('email', mail), updated_at = now()
   where user_id = p_member and provider = 'email';
  perform set_config('app.trainee_convert', 'on', true);
  update public.profiles set grade = 'FC', emp_no = e, meritz_no = coalesce(p.convert_meritz_no, meritz_no),
         appointed_at = coalesce(appointed_at, current_date), rookie = true,
         convert_emp_no = null, convert_meritz_no = null, convert_at = null
   where id = p_member;
  perform set_config('app.trainee_convert', 'off', true);
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
    values (me, (select name from public.profiles where id = me), 'profiles', p_member, 'trainee_to_fc');
  return 'ok';
end $$;
revoke execute on function public.trainee_convert(uuid, boolean) from public, anon;
grant execute on function public.trainee_convert(uuid, boolean) to authenticated;
