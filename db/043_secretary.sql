-- 043: 비서 역할 + 비서 업무(업무 캘린더 · 위촉 · 시험)
--  · 비서 = 직급 '스태프' + is_secretary. 랭킹·3W 등 '스태프' 제외 규칙이 그대로 적용됨 (팀 소속 없음)
--  · 비서는 지점 전체 계약·실적을 '봄' (can_see). 가망고객·하루 기록·예상 계약·직급 변경 같은 FC 개인 영역은 예전 규칙 그대로
--  · 위촉·시험 후보의 주민번호·주소·연락처·계좌는 암호화해 따로 저장 (2-1, 서정원 결정 2026-12-04)
--    비서·운영자·그 팀 SM만 열 수 있고, 열 때마다 기록, 위촉 30일 뒤 자동 삭제
--  · 먼슬리 확정 알림 15일 → 20일

-- ---------------------------------------------------------------- 1) 역할
alter table public.profiles add column if not exists is_secretary boolean not null default false;

do $$ declare c text; begin
  select conname into c from pg_constraint
   where conrelid = 'public.profiles'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%requested_grade%';
  if c is not null then execute format('alter table public.profiles drop constraint %I', c); end if;
end $$;
alter table public.profiles add constraint profiles_requested_grade_check
  check (requested_grade in ('FC', 'SM', 'BM', '스태프', '비서'));

create or replace function app.is_secretary() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and is_secretary)
$$;

-- 예전 can_see (본인·관리자) — 비서를 빼야 하는 표에서 씀
create or replace function app.can_see_core(member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (auth.uid() = member and app.is_member()) or app.can_manage(member)
$$;
-- can_see: + 비서(지점 전체 보기)
create or replace function app.can_see(member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.can_see_core(member) or app.is_secretary()
$$;
grant execute on function app.is_secretary(), app.can_see_core(uuid) to authenticated;

-- 비서가 들어가면 안 되는 곳은 예전 규칙으로 고정
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or app.can_see_core(id)) with check (id = auth.uid() or app.can_see_core(id));
drop policy if exists sales_all on public.sales_entries;
create policy sales_all on public.sales_entries for all to authenticated
  using (app.can_see_core(member_id)) with check (app.can_see_core(member_id));
drop policy if exists prospects_all on public.prospects;
create policy prospects_all on public.prospects for all to authenticated
  using (app.can_see_core(owner_id)) with check (app.can_see_core(owner_id));
drop policy if exists msettings_all on public.member_settings;
create policy msettings_all on public.member_settings for all to authenticated
  using (app.can_see_core(member_id)) with check (app.can_see_core(member_id));
drop policy if exists daily_plans_all on public.daily_plans;
create policy daily_plans_all on public.daily_plans for all to authenticated
  using (app.can_see_core(member_id)) with check (app.can_see_core(member_id));
drop policy if exists pr_read on public.leads;
create policy pr_read on public.leads for select to authenticated using (app.can_see_core(member_id));
drop policy if exists pl_read on public.lead_logs;
create policy pl_read on public.lead_logs for select to authenticated using (app.can_see_core(member_id));

-- 가입: 비서 신청은 팀 없음, 승인은 운영자만(011 규칙: FC 외 신청), 승인되면 스태프+비서
create or replace function app.guard_profile_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if app.is_owner() then return new; end if;
  if new.id is distinct from auth.uid() then raise exception '본인 계정만 가입 신청할 수 있어요'; end if;
  new.requested_grade := coalesce(new.requested_grade, 'FC');
  if new.requested_grade in ('BM', '스태프', '비서') then new.team_id := null; end if;
  new.active := false; new.grade := 'FC'; new.is_owner := false; new.can_sync := false; new.is_secretary := false;
  new.approved_at := null; new.approved_by := null; new.asm_id := null; new.rookie := false;
  return new;
end $$;

create or replace function app.tg_secretary_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.active and not old.active and old.requested_grade = '비서' then
    new.grade := '스태프'; new.is_secretary := true; new.team_id := null;
  end if;
  if new.is_secretary is distinct from old.is_secretary and auth.uid() is not null and not app.is_owner()
     and not (new.active and not old.active and old.requested_grade = '비서') then
    raise exception '비서 지정은 운영자(서정원)만 할 수 있어요';
  end if;
  return new;
end $$;
drop trigger if exists secretary_guard on public.profiles;
create trigger secretary_guard before update on public.profiles for each row execute function app.tg_secretary_guard();

-- ---------------------------------------------------------------- 2) 위촉·시험 후보 (민감정보 칸 없음)
create table if not exists public.appointees (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) between 1 and 40),
  team_id        uuid references public.teams(id) on delete set null,
  introducer_id  uuid references public.profiles(id) on delete set null,   -- 도입자
  region         text check (length(region) <= 20),                         -- 활동지역 (한 곳)
  stage          text not null default 'exam' check (stage in ('exam', 'edu', 'docs', 'done', 'dropped')),
  exam_date      date,                -- 시험일
  exam_fee_paid  date,                -- 시험비 입금 확인일
  consent_at     date,                -- 시험용 신용정보조회동의서 서명일 (서명·PDF는 저장 안 함)
  exam_passed_at date,                -- 생명 시험 합격일
  edu_done_at    date,                -- 생명 교육 이수일 (끝난 날)
  info_got_at    date,                -- 위촉정보 받은 날
  docs           jsonb not null default '{}'::jsonb,   -- 모바일 위촉 서류 체크 {key: 'YYYY-MM-DD'}
  printed_at     date,                -- 모바일 작성 프로세스 출력·전달
  appointed_at   date,                -- 위촉일
  memo           text check (length(memo) <= 500),
  created_by     uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists appointees_stage on public.appointees (stage, exam_date);

-- 보기: 비서·운영자·그 팀 SM / 쓰기: 비서·운영자
create or replace function app.can_see_appointee(p_team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_secretary() or app.is_owner() or exists (
    select 1 from public.profiles me where me.id = auth.uid() and me.active and me.grade = 'SM'
      and me.team_id is not null and me.team_id = p_team)
$$;
grant execute on function app.can_see_appointee(uuid) to authenticated;
alter table public.appointees enable row level security;
grant select, insert, update, delete on public.appointees to authenticated;
drop policy if exists ap_read on public.appointees;
create policy ap_read on public.appointees for select to authenticated using (app.can_see_appointee(team_id));
drop policy if exists ap_write on public.appointees;
create policy ap_write on public.appointees for all to authenticated
  using (app.is_secretary() or app.is_owner()) with check (app.is_secretary() or app.is_owner());

-- ---------------------------------------------------------------- 2-1) 위촉·시험 개인정보 (암호화 · 서정원 결정 2026-12-04)
--  · 주민번호·주소·연락처·이메일·은행/계좌를 한 덩어리(JSON)로 pgcrypto 암호화해 저장
--  · 암호 키는 app 스키마의 비공개 표에만 (앱 사용자는 표를 직접 못 읽음, 아래 함수로만)
--  · 읽기: 비서·운영자·그 팀 SM, 읽을 때마다 audit_log에 남김 / 쓰기: 비서·운영자
--  · 위촉 완료(appointed_at) 30일 뒤 또는 중단 30일 뒤 자동 삭제 (매일 새벽)
create extension if not exists pgcrypto with schema extensions;
create table if not exists app.pii_key (id int primary key default 1 check (id = 1), k text not null);
insert into app.pii_key (k) select encode(extensions.gen_random_bytes(32), 'base64') where not exists (select 1 from app.pii_key);
revoke all on app.pii_key from public, anon, authenticated;

create table if not exists public.appointee_pii (
  appointee_id uuid primary key references public.appointees(id) on delete cascade,
  enc          bytea not null,
  updated_by   uuid references public.profiles(id) on delete set null,
  updated_at   timestamptz not null default now()
);
alter table public.appointee_pii enable row level security;   -- 정책 없음 = 표로는 아무도 못 봄, 함수로만
revoke all on public.appointee_pii from anon, authenticated;

-- 저장 (p: {rrn, address, phone, email, bank, account}) — 빈 값 키는 빼고 저장
create or replace function public.appointee_pii_set(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare clean jsonb;
begin
  if not (app.is_secretary() or app.is_owner()) then raise exception '비서·운영자만 저장할 수 있어요'; end if;
  if not exists (select 1 from public.appointees where id = p_id) then raise exception '후보를 찾지 못했어요'; end if;
  select coalesce(jsonb_object_agg(k, left(trim(v), 200)), '{}'::jsonb) into clean
    from jsonb_each_text(coalesce(p, '{}'::jsonb)) as e(k, v)
   where k in ('rrn', 'address', 'phone', 'email', 'bank', 'account') and trim(coalesce(v, '')) <> '';
  if clean = '{}'::jsonb then delete from public.appointee_pii where appointee_id = p_id;
  else
    insert into public.appointee_pii (appointee_id, enc, updated_by, updated_at)
    values (p_id, extensions.pgp_sym_encrypt(clean::text, (select k from app.pii_key)), auth.uid(), now())
    on conflict (appointee_id) do update set enc = excluded.enc, updated_by = excluded.updated_by, updated_at = now();
  end if;
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'appointee_pii', p_id, 'write');
end $$;

-- 열어 보기 (권한 있는 사람만, 기록 남김)
create or replace function public.appointee_pii_get(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; e bytea;
begin
  select * into a from public.appointees where id = p_id;
  if not found or not app.can_see_appointee(a.team_id) then raise exception '볼 수 있는 권한이 없어요'; end if;
  select enc into e from public.appointee_pii where appointee_id = p_id;
  if e is null then return '{}'::jsonb; end if;
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'appointee_pii', p_id, 'read');
  return extensions.pgp_sym_decrypt(e, (select k from app.pii_key))::jsonb;
end $$;

-- 저장돼 있는지만 (목록 표시용, 기록 안 남김)
create or replace function public.appointee_pii_has() returns setof uuid
language sql stable security definer set search_path = public as $$
  select p.appointee_id from public.appointee_pii p join public.appointees a on a.id = p.appointee_id
   where app.can_see_appointee(a.team_id)
$$;
revoke execute on function public.appointee_pii_set(uuid, jsonb), public.appointee_pii_get(uuid), public.appointee_pii_has() from public, anon;
grant execute on function public.appointee_pii_set(uuid, jsonb), public.appointee_pii_get(uuid), public.appointee_pii_has() to authenticated;

-- 자동 삭제: 위촉 30일 뒤 · 중단 30일 뒤
create or replace function app.purge_appointee_pii() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from public.appointee_pii p using public.appointees a
   where a.id = p.appointee_id
     and ((a.stage = 'done' and a.appointed_at is not null and a.appointed_at < current_date - 30)
       or (a.stage = 'dropped' and a.updated_at < now() - interval '30 days'));
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function app.purge_appointee_pii() from public, anon, authenticated;
select cron.unschedule(jobname) from cron.job where jobname = 'pf_purge_appointee_pii';
select cron.schedule('pf_purge_appointee_pii', '30 18 * * *', $$select app.purge_appointee_pii()$$);   -- 매일 03:30 (한국)

-- ---------------------------------------------------------------- 3) 업무 캘린더: 직접 넣은 일정 + 끝낸 표시
create table if not exists public.sec_events (
  id          uuid primary key default gen_random_uuid(),
  day         date not null,
  title       text not null check (length(trim(title)) between 1 and 100),
  memo        text check (length(memo) <= 500),
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists sec_events_day on public.sec_events (day);
-- 자동 일정(예: trophy:2026-12, envelope:2026-12-08)과 직접 일정(ev:<id>)의 '끝냄' 표시
create table if not exists public.sec_done (
  key      text primary key check (length(key) <= 80),
  done_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  done_at  timestamptz not null default now()
);
-- 비서가 보낸 알림 기록 (누가·언제·누구에게) — 같은 알림 두 번 보내기 방지·확인용
create table if not exists public.sec_sends (
  id        uuid primary key default gen_random_uuid(),
  key       text check (length(key) <= 80),     -- 예: w3:<member>:25, exam:<appointee>, fee:<appointee>
  kind      text not null,
  title     text not null,
  body      text,
  to_ids    uuid[] not null default '{}',
  ok        int not null default 0,
  sent_by   uuid references public.profiles(id) on delete set null,
  sent_at   timestamptz not null default now()
);
create index if not exists sec_sends_key on public.sec_sends (key);

alter table public.sec_events enable row level security;
alter table public.sec_done enable row level security;
alter table public.sec_sends enable row level security;
grant select, insert, update, delete on public.sec_events, public.sec_done to authenticated;
grant select on public.sec_sends to authenticated;   -- 쓰기는 Edge Function(서비스 키)만
drop policy if exists se_all on public.sec_events;
create policy se_all on public.sec_events for all to authenticated
  using (app.is_secretary() or app.is_owner()) with check (app.is_secretary() or app.is_owner());
drop policy if exists sd_all on public.sec_done;
create policy sd_all on public.sec_done for all to authenticated
  using (app.is_secretary() or app.is_owner()) with check (app.is_secretary() or app.is_owner());
drop policy if exists ss_read on public.sec_sends;
create policy ss_read on public.sec_sends for select to authenticated using (app.is_secretary() or app.is_owner());

-- ---------------------------------------------------------------- 4) 먼슬리 확정 15일 → 20일
select cron.unschedule(jobname) from cron.job where jobname = 'pf_rank_monthly_final';
select cron.schedule('pf_rank_monthly_final', '0 3 20 * *', $$select app.call_rank_notify('monthly_final')$$);

-- ---------------------------------------------------------------- 5) 비서에게 요청 (카톡 대신 앱으로: 고등·가입제안서·청약서·청구 등)
--  · 요청서: 누가·무엇을·어느 보험사·어느 고객(이름) / 상태 접수→진행 중→완료(또는 보완: FC가 서류·정보를 더 줘야 함) / 비서 답
--  · 고등에 필요한 고객 정보(주민번호·연락처·주소·직업 등)는 위촉 개인정보와 같은 방식으로 암호화(2-1의 키),
--    비서·운영자만 함수로 열람(기록 남음), 완료·취소 7일 뒤 자동 삭제
--  · 보험사 전산 로그인은 6)의 FC별 암호화 보관을 씀 (요청서에는 비밀번호 칸 없음)
create table if not exists public.sec_requests (
  id          uuid primary key default gen_random_uuid(),
  member_id   uuid not null default auth.uid() references public.profiles(id) on delete cascade,   -- 요청한 FC·SM
  kind        text not null check (kind in ('custreg', 'proposal', 'application', 'claim', 'etc')),
  insurer     text check (length(insurer) <= 30),
  customer    text check (length(customer) <= 40),            -- 고객 이름만
  consent     boolean not null default false,                  -- 고객 동의 받음 (고등)
  memo        text check (length(memo) <= 1000),
  status      text not null default 'new' check (status in ('new', 'doing', 'done', 'hold', 'cancel')),
  reply       text check (length(reply) <= 500),
  otp_asked_at timestamptz,                                     -- 비서가 FC 아이디로 로그인하며 인증번호를 보낸 때 (고등)
  handled_by  uuid references public.profiles(id) on delete set null,
  done_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists sec_requests_st on public.sec_requests (status, created_at desc);
create index if not exists sec_requests_m on public.sec_requests (member_id, created_at desc);
alter table public.sec_requests enable row level security;
grant select, insert, update on public.sec_requests to authenticated;
drop policy if exists sr_read on public.sec_requests;
create policy sr_read on public.sec_requests for select to authenticated
  using (member_id = auth.uid() or app.is_secretary() or app.is_owner());
drop policy if exists sr_ins on public.sec_requests;
create policy sr_ins on public.sec_requests for insert to authenticated
  with check (member_id = auth.uid() and app.is_member() and status = 'new');
drop policy if exists sr_upd on public.sec_requests;
create policy sr_upd on public.sec_requests for update to authenticated
  using (app.is_secretary() or app.is_owner() or (member_id = auth.uid() and status = 'new'))
  with check (app.is_secretary() or app.is_owner() or (member_id = auth.uid() and status in ('new', 'cancel')));

-- 요청자는 내용만(접수 상태일 때), 비서는 상태·답만. 누가 요청했는지·종류는 못 바꿈. 수정 시각 자동
create or replace function app.tg_sec_request() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.member_id is distinct from old.member_id or new.kind is distinct from old.kind or new.created_at is distinct from old.created_at then
    raise exception '요청한 사람·종류는 바꿀 수 없어요'; end if;
  if not (app.is_secretary() or app.is_owner()) and (new.reply is distinct from old.reply or new.otp_asked_at is distinct from old.otp_asked_at or new.handled_by is distinct from old.handled_by or new.done_at is distinct from old.done_at) then
    raise exception '비서만 처리할 수 있어요'; end if;
  new.updated_at := now();
  if new.status = 'done' and old.status <> 'done' then new.done_at := now(); end if;
  return new;
end $$;
drop trigger if exists sec_request_guard on public.sec_requests;
create trigger sec_request_guard before update on public.sec_requests for each row execute function app.tg_sec_request();

create table if not exists public.sec_request_pii (
  request_id uuid primary key references public.sec_requests(id) on delete cascade,
  enc        bytea not null,
  created_at timestamptz not null default now()
);
alter table public.sec_request_pii enable row level security;
revoke all on public.sec_request_pii from anon, authenticated;

-- 요청한 본인이 고객 정보 붙이기 (요청 직후 한 번)
create or replace function public.sec_request_pii_set(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare clean jsonb;
begin
  if not exists (select 1 from public.sec_requests where id = p_id and member_id = auth.uid() and status = 'new') then raise exception '내가 접수한 요청에만 붙일 수 있어요'; end if;
  select coalesce(jsonb_object_agg(k, left(trim(v), 300)), '{}'::jsonb) into clean
    from jsonb_each_text(coalesce(p, '{}'::jsonb)) as e(k, v)
   where k in ('rrn', 'phone', 'address', 'job', 'email', 'etc') and trim(coalesce(v, '')) <> '';
  if clean = '{}'::jsonb then return; end if;
  insert into public.sec_request_pii (request_id, enc) values (p_id, extensions.pgp_sym_encrypt(clean::text, (select k from app.pii_key)))
  on conflict (request_id) do update set enc = excluded.enc, created_at = now();
end $$;
create or replace function public.sec_request_pii_get(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e bytea;
begin
  if not (app.is_secretary() or app.is_owner()) then raise exception '비서만 열 수 있어요'; end if;
  select enc into e from public.sec_request_pii where request_id = p_id;
  if e is null then return '{}'::jsonb; end if;
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'sec_request_pii', p_id, 'read');
  return extensions.pgp_sym_decrypt(e, (select k from app.pii_key))::jsonb;
end $$;
create or replace function public.sec_request_pii_has() returns setof uuid
language sql stable security definer set search_path = public as $$
  select request_id from public.sec_request_pii where app.is_secretary() or app.is_owner()
$$;
revoke execute on function public.sec_request_pii_set(uuid, jsonb), public.sec_request_pii_get(uuid), public.sec_request_pii_has() from public, anon;
grant execute on function public.sec_request_pii_set(uuid, jsonb), public.sec_request_pii_get(uuid), public.sec_request_pii_has() to authenticated;

create or replace function app.purge_request_pii() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from public.sec_request_pii p using public.sec_requests r
   where r.id = p.request_id and r.status in ('done', 'cancel') and r.updated_at < now() - interval '7 days';
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function app.purge_request_pii() from public, anon, authenticated;
select cron.unschedule(jobname) from cron.job where jobname = 'pf_purge_request_pii';
select cron.schedule('pf_purge_request_pii', '40 18 * * *', $$select app.purge_request_pii()$$);


-- ---------------------------------------------------------------- 6) FC별 보험사 전산 로그인 보관 + 인증번호 전달 (서정원 결정 2026-12-04)
--  카톡 평문 대신 앱 안에서. 원칙: 꼭 필요한 것만, 서버에서 암호화, 볼 수 있는 사람 최소, 열람 기록, 쓰임 끝나면 삭제
--  · 아이디·비밀번호는 한 덩어리로 암호화(2-1의 키). 표는 앱에서 직접 못 읽고 함수로만
--  · FC 본인: 가입 신청 직후(승인 전)부터 넣기·고치기·지우기·자기 것 보기. 비서·운영자(서정원): 전체 열람. 열 때마다 기록. 비서가 주기 변경 후 새 비번 저장
--  · 퇴사(left_at)·비활성 처리되면 그 사람 로그인 정보·인증번호 바로 삭제
--  · 인증번호: FC → 비서, 10분 지나면 안 보이고 5분마다 지움. 비서가 열면 기록
--  · 고등 순서(서정원 2026-12-04): FC가 고객 동의 받고 정보와 함께 고등 요청 → 비서가 FC 아이디로 보험사 전산 로그인, 인증번호 발송
--    → 비서가 앱에서 '인증번호 요청'(otp_asked_at, FC 폰 알림) → FC가 받은 번호를 앱으로 보냄(request_id) → 비서가 그 번호로 로그인해 등록
create table if not exists public.insurer_logins (
  id             uuid primary key default gen_random_uuid(),
  member_id      uuid not null references public.profiles(id) on delete cascade,
  insurer        text not null check (length(insurer) between 1 and 30),
  enc            bytea not null,                  -- {"login": .., "pw": ..}
  pw_changed_at  date,                            -- 마지막 비번 변경일 (주기 알림용)
  updated_by     uuid references public.profiles(id) on delete set null,
  updated_at     timestamptz not null default now(),
  unique (member_id, insurer)
);
alter table public.insurer_logins enable row level security;
revoke all on public.insurer_logins from anon, authenticated;

-- 가입 신청 중(승인 전)인 본인도 넣을 수 있게: 프로필이 있고 퇴사·반려가 아니면 됨
create or replace function app.is_self_alive() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and left_at is null)
$$;
-- 목록 (비밀값 없음): 본인 것 또는 비서·운영자는 전체
create or replace function public.cred_list(p_member uuid default null)
returns table (id uuid, member_id uuid, insurer text, pw_changed_at date, updated_at timestamptz, updated_by uuid)
language sql stable security definer set search_path = public as $$
  select l.id, l.member_id, l.insurer, l.pw_changed_at, l.updated_at, l.updated_by from public.insurer_logins l
   where ((l.member_id = auth.uid() and app.is_self_alive()) or app.is_secretary() or app.is_owner())
     and (p_member is null or l.member_id = p_member)
   order by l.member_id, l.insurer
$$;
-- 넣기·고치기: 본인 또는 비서·운영자. 빈 칸(null·'')은 예전 값 유지. 비번을 바꾸면 변경일 갱신
create or replace function public.cred_set(p_member uuid, p_insurer text, p_login text, p_pw text) returns uuid
language plpgsql security definer set search_path = public as $$
declare old jsonb := '{}'::jsonb; e bytea; v jsonb; rid uuid; ins text := left(trim(coalesce(p_insurer, '')), 30);
begin
  if p_member is null then p_member := auth.uid(); end if;
  if not ((p_member = auth.uid() and app.is_self_alive()) or app.is_secretary() or app.is_owner()) then raise exception '본인이나 비서만 넣을 수 있어요'; end if;
  if ins = '' then raise exception '보험사를 골라 주세요'; end if;
  select enc into e from public.insurer_logins where member_id = p_member and insurer = ins;
  if e is not null then old := extensions.pgp_sym_decrypt(e, (select k from app.pii_key))::jsonb; end if;
  v := jsonb_build_object('login', coalesce(nullif(left(trim(coalesce(p_login, '')), 60), ''), old->>'login', ''),
                          'pw', coalesce(nullif(left(coalesce(p_pw, ''), 60), ''), old->>'pw', ''));
  if v->>'login' = '' then raise exception '아이디를 넣어 주세요'; end if;
  insert into public.insurer_logins (member_id, insurer, enc, pw_changed_at, updated_by)
  values (p_member, ins, extensions.pgp_sym_encrypt(v::text, (select k from app.pii_key)), case when coalesce(p_pw, '') <> '' then current_date end, auth.uid())
  on conflict (member_id, insurer) do update set enc = excluded.enc, updated_by = excluded.updated_by, updated_at = now(),
    pw_changed_at = coalesce(excluded.pw_changed_at, public.insurer_logins.pw_changed_at)
  returning id into rid;
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'insurer_logins', rid, 'write');
  return rid;
end $$;
-- 열어 보기: FC 본인(자기 것) · 비서 · 운영자, 기록 (서정원 2026-12-04: 본인 것은 계속 볼 수 있게)
create or replace function public.cred_get(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare e bytea;
begin
  select enc into e from public.insurer_logins
   where id = p_id and ((member_id = auth.uid() and app.is_self_alive()) or app.is_secretary() or app.is_owner());
  if e is null and not (app.is_secretary() or app.is_owner()) then raise exception '본인이나 비서만 열 수 있어요'; end if;
  if e is null then return null; end if;
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'insurer_logins', p_id, 'read');
  return extensions.pgp_sym_decrypt(e, (select k from app.pii_key))::jsonb;
end $$;
create or replace function public.cred_del(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.insurer_logins where id = p_id and (member_id = auth.uid() or app.is_secretary() or app.is_owner());
  if found then insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
    values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'insurer_logins', p_id, 'delete'); end if;
end $$;

-- 인증번호 (FC → 비서)
create table if not exists public.cred_otps (
  id          uuid primary key default gen_random_uuid(),
  member_id   uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  insurer     text not null check (length(insurer) between 1 and 30),
  request_id  uuid references public.sec_requests(id) on delete set null,   -- 어느 요청(고등)의 인증번호인지
  enc         bytea not null,
  read_at     timestamptz,
  read_by     uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.cred_otps enable row level security;
revoke all on public.cred_otps from anon, authenticated;
create or replace function public.otp_send(p_insurer text, p_code text, p_request uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid; c text := left(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'), 12);
begin
  if not app.is_member() then raise exception '승인된 사용자만 보낼 수 있어요'; end if;
  if c = '' then raise exception '인증번호를 넣어 주세요'; end if;
  if p_request is not null and not exists (select 1 from public.sec_requests where id = p_request and member_id = auth.uid()) then p_request := null; end if;
  insert into public.cred_otps (insurer, request_id, enc) values (left(trim(coalesce(nullif(p_insurer, ''), '기타')), 30), p_request, extensions.pgp_sym_encrypt(c, (select k from app.pii_key)))
  returning id into rid; return rid;
end $$;
-- 10분 안 것만. 비서·운영자는 전체, 본인은 자기 것(번호 없이)
create or replace function public.otp_list()
returns table (id uuid, member_id uuid, insurer text, request_id uuid, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = public as $$
  select o.id, o.member_id, o.insurer, o.request_id, o.created_at, o.read_at from public.cred_otps o
   where o.created_at > now() - interval '10 minutes' and (o.member_id = auth.uid() or app.is_secretary() or app.is_owner())
   order by o.created_at desc
$$;
create or replace function public.otp_get(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare e bytea;
begin
  if not (app.is_secretary() or app.is_owner()) then raise exception '비서만 열 수 있어요'; end if;
  select enc into e from public.cred_otps where id = p_id and created_at > now() - interval '10 minutes';
  if e is null then raise exception '시간이 지나 지워졌어요. 다시 받아 주세요'; end if;
  update public.cred_otps set read_at = coalesce(read_at, now()), read_by = coalesce(read_by, auth.uid()) where id = p_id;
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'cred_otps', p_id, 'read');
  return extensions.pgp_sym_decrypt(e, (select k from app.pii_key));
end $$;
revoke execute on function public.cred_list(uuid), public.cred_set(uuid, text, text, text), public.cred_get(uuid), public.cred_del(uuid),
  public.otp_send(text, text, uuid), public.otp_list(), public.otp_get(uuid) from public, anon;
grant execute on function public.cred_list(uuid), public.cred_set(uuid, text, text, text), public.cred_get(uuid), public.cred_del(uuid),
  public.otp_send(text, text, uuid), public.otp_list(), public.otp_get(uuid) to authenticated;

create or replace function app.purge_otps() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin delete from public.cred_otps where created_at < now() - interval '10 minutes'; get diagnostics n = row_count; return n; end $$;
revoke execute on function app.purge_otps() from public, anon, authenticated;
select cron.unschedule(jobname) from cron.job where jobname = 'pf_purge_otps';
select cron.schedule('pf_purge_otps', '*/5 * * * *', $$select app.purge_otps()$$);

-- 퇴사·비활성 처리되면 그 사람 로그인 정보·인증번호 삭제
create or replace function app.tg_cred_leave() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.left_at is not null and old.left_at is null) or (old.active and not new.active) then
    delete from public.insurer_logins where member_id = new.id;
    delete from public.cred_otps where member_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists cred_leave on public.profiles;
create trigger cred_leave after update of active, left_at on public.profiles for each row execute function app.tg_cred_leave();
