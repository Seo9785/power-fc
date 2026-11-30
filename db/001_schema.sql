-- =====================================================================
-- 파워지점 FC 통합 앱 — 데이터베이스 설계 v1
-- Supabase SQL Editor 에 그대로 붙여 넣어 한 번 실행합니다.
--
-- 원칙
--  1) 로그인한 사람만 읽고 쓸 수 있음 (비로그인 anon 은 모든 표 접근 불가)
--  2) FC·ASM 은 자기 데이터만, SM 은 자기 팀, BM 은 지점 전체 (데이터베이스가 직접 막음 = RLS)
--     사이트 설정·계정 발급·권한 변경 같은 중요한 일은 운영자(is_owner)만
--  3) 계좌번호·주민번호·병력은 저장하는 칸 자체를 만들지 않음
--  4) 고객·청구 정보를 바꾸면 누가 언제 했는지 접근 기록(audit_log)에 남김
-- =====================================================================


create schema if not exists app;

-- ---------------------------------------------------------------- 팀 · 사용자
create table public.teams (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  created_at  timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  name        text not null,
  grade       text not null default 'FC' check (grade in ('BM', 'SM', 'ASM', 'FC', '스태프')),
                                           -- BM 지점장 · SM 부지점장(팀장) · ASM 예비부지점장 · FC 영업사원
  is_owner    boolean not null default false,  -- 운영자(사이트 설정·계정·권한). 서정원 님만
  can_sync    boolean not null default false,  -- 에즈 동기화 권한 (총무·운영자)
  team_id     uuid references public.teams(id) on delete set null,
  emp_no      text unique,                 -- 사원번호 (로그인 아이디로 사용)
  az_name     text,                        -- 에즈 '모집인' 칸 이름 (동명이인 대비해 따로 둠)
  asm_id        uuid references public.profiles(id) on delete set null,   -- 소속 ASM
  introducer_id uuid references public.profiles(id) on delete set null,   -- 도입자
  appointed_at  date,                                                    -- 위촉일
  rookie        boolean not null default false,                          -- 신입 순위 대상
  phone       text,
  active      boolean not null default false,   -- 승인되면 true
  approved_at timestamptz,
  approved_by uuid references public.profiles(id) on delete set null,
  left_at     date,                             -- 퇴사일
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- 권한 도우미
create or replace function app.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active)
$$;

-- 운영자: 사이트 설정·계정 발급·권한 변경
create or replace function app.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and is_owner)
$$;

-- 에즈 동기화: 운영자 또는 동기화 권한자(총무)
create or replace function app.can_sync() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and (is_owner or can_sync))
$$;

-- 지점 전체 관리자: 운영자 또는 BM
create or replace function app.is_bm() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and (is_owner or grade = 'BM'))
$$;

-- 이 사람(member)을 관리할 수 있는가: 운영자·BM(전체) / SM(같은 팀)
create or replace function app.can_manage(member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles me
    where me.id = auth.uid() and me.active and (
      me.is_owner or me.grade = 'BM'
      or (me.grade = 'SM' and me.team_id is not null
          and me.team_id = (select p.team_id from public.profiles p where p.id = member))
    )
  )
$$;

-- 이 사람(member)의 데이터를 볼 수 있는가: 본인 또는 관리자
create or replace function app.can_see(member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (auth.uid() = member and app.is_member()) or app.can_manage(member)
$$;

revoke all on schema app from public;
grant usage on schema app to authenticated;
grant execute on all functions in schema app to authenticated;

-- ---------------------------------------------------------------- 고객
create table public.customers (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id),   -- 담당 FC
  name        text not null,
  birth       date,
  gender      text check (gender in ('M', 'F')),
  phone       text,
  address     text,
  job         text,
  memo        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.customers (owner_id);
create index on public.customers (name);

-- ---------------------------------------------------------------- 계약 (에즈 전산 기준)
create table public.policies (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid references public.profiles(id),        -- 담당 FC
  recruiter_id    uuid references public.profiles(id),        -- 모집인
  insurer         text not null,
  policy_no       text not null,
  kind            text check (kind in ('life', 'damage', 'auto', 'general')),
  product         text,
  premium         integer,
  canp            integer,
  contract_date   date,
  status          text,                 -- 정상/미결/실효/해지/철회 …
  paid_count      integer,              -- 납입회차
  last_paid_month text,                 -- 최종납입월 YYYY-MM
  unpaid_count    integer default 0,    -- 미납 회차
  contractor_id   uuid references public.customers(id) on delete set null,
  insured_id      uuid references public.customers(id) on delete set null,
  contractor_name text,
  insured_name    text,
  source          text not null default 'az' check (source in ('az', 'manual')),
  synced_at       timestamptz,
  created_at      timestamptz not null default now(),
  unique (insurer, policy_no)
);
create index on public.policies (owner_id);
create index on public.policies (recruiter_id);
create index on public.policies (status);
create index on public.policies (contract_date);

-- ---------------------------------------------------------------- FC 실적 입력 (급여계산기 '계약 입력')
create table public.sales_entries (
  id            uuid primary key default gen_random_uuid(),
  member_id     uuid not null references public.profiles(id),
  month         text not null check (month ~ '^\d{4}-\d{2}$'),
  week          smallint check (week between 1 and 5),
  type          text not null check (type in ('life', 'damage')),
  insurer       text,
  product_name  text,
  premium       integer not null,
  rate          numeric,                -- 환산율(%)
  period        text,
  insured_label text,
  policy_id     uuid references public.policies(id) on delete set null,   -- 에즈 계약과 연결되면 채움
  created_at    timestamptz not null default now()
);
create index on public.sales_entries (member_id, month);

-- ---------------------------------------------------------------- 증권전달 · 모니터링
create table public.deliveries (
  id             uuid primary key default gen_random_uuid(),
  member_id      uuid not null references public.profiles(id),
  sales_entry_id uuid unique references public.sales_entries(id) on delete cascade,
  policy_id      uuid unique references public.policies(id) on delete cascade,
  contract_date  date,
  delivered_at   date,
  method         text,
  monitored_at   date,
  checks         jsonb not null default '{}',
  memo           text,
  excluded       boolean not null default false,
  updated_at     timestamptz not null default now(),
  check (sales_entry_id is not null or policy_id is not null)
);

-- ---------------------------------------------------------------- 가망 · TA
create table public.prospects (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles(id),
  customer_id   uuid references public.customers(id) on delete set null,
  name          text not null,
  grp           text not null default 'B' check (grp in ('A', 'B', 'C')),
  memo          text,
  birthday      text,                    -- MM-DD
  last_contact  date,
  next_contact  date,
  created_at    timestamptz not null default now()
);
create index on public.prospects (owner_id, next_contact);

-- ---------------------------------------------------------------- 보험금 청구 이력 (계좌·주민번호 칸 없음)
create table public.claims (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles(id),
  customer_id  uuid references public.customers(id) on delete set null,
  policy_id    uuid references public.policies(id) on delete set null,
  insurer      text not null,
  claim_type   text,                     -- 실손/진단/수술/입원/후유장해 …
  treat_date   date,
  amount       integer,                  -- 청구 예상 금액
  route        text check (route in ('fax', 'mobile_fax', 'mail', 'silson24', 'app', 'visit')),
  status       text not null default '작성' check (status in ('작성', '서명대기', '발송', '접수', '보완요청', '지급', '부지급', '취소')),
  sent_at      date,
  paid_at      date,
  paid_amount  integer,
  memo         text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index on public.claims (owner_id, status);

-- ---------------------------------------------------------------- 보험사 청구 접수 정보 (관리자가 관리, 모두 읽기)
create table public.insurer_claim_info (
  insurer             text primary key,
  fax                 text,
  fax_limit           integer,          -- 팩스 접수 가능 금액(원), null = 확인 필요
  mobile_fax_limit    integer,
  needs_personal_fax  boolean default false,   -- 고객 전용 팩스번호 발급 필요
  mail_address        text,
  call_center         text,
  form_url            text,
  notes               text,
  verified_at         date,
  updated_at          timestamptz not null default now()
);

-- ---------------------------------------------------------------- 사용자별 설정 (급여 계산 항목 등 기존 구조 이전용)
create table public.member_settings (
  member_id  uuid not null references public.profiles(id) on delete cascade,
  key        text not null,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (member_id, key)
);
create table public.branch_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- 접근 기록
create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  actor_name  text,
  tbl         text not null,
  row_id      uuid,
  action      text not null,
  at          timestamptz not null default now()
);
create index on public.audit_log (at desc);

create or replace function app.audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), tg_table_name,
          coalesce((case when tg_op = 'DELETE' then old.id else new.id end), null), tg_op);
  return coalesce(new, old);
end $$;

create trigger audit_customers after insert or update or delete on public.customers for each row execute function app.audit();
create trigger audit_claims    after insert or update or delete on public.claims    for each row execute function app.audit();
create trigger audit_profiles  after insert or update or delete on public.profiles  for each row execute function app.audit();

create or replace function app.touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger touch_customers  before update on public.customers  for each row execute function app.touch();
create trigger touch_claims     before update on public.claims     for each row execute function app.touch();
create trigger touch_deliveries before update on public.deliveries for each row execute function app.touch();

-- 가입 신청: 본인이 자기 줄을 만들면 무조건 '승인 대기 FC' 로 들어감 (운영자가 만들 때만 예외)
create or replace function app.guard_profile_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;   -- SQL 편집기·서버(service_role) 작업은 통과 (비로그인 anon 은 표 권한 자체가 없음)
  if app.is_owner() then return new; end if;
  if new.id is distinct from auth.uid() then raise exception '본인 계정만 가입 신청할 수 있어요'; end if;
  new.active := false; new.grade := 'FC'; new.is_owner := false; new.can_sync := false;
  new.approved_at := null; new.approved_by := null; new.asm_id := null; new.rookie := false;
  return new;
end $$;
create trigger guard_profile_insert before insert on public.profiles for each row execute function app.guard_profile_insert();

-- 사용자 정보 변경 권한
--  · 운영자만: 운영자 지정, 사원번호
--  · 운영자·BM: 팀 이동, 모든 직급(BM·SM 포함)
--  · 같은 팀 SM: 가입 승인·퇴사 처리, FC↔ASM 지정, 소속 ASM·도입자·위촉일·신입·에즈 이름
--  · 본인: 이름·연락처
create or replace function app.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;   -- SQL 편집기·서버(service_role) 작업은 통과 (비로그인 anon 은 표 권한 자체가 없음)
  if app.is_owner() then return new; end if;
  if new.is_owner is distinct from old.is_owner or new.can_sync is distinct from old.can_sync
     or new.emp_no is distinct from old.emp_no then
    raise exception '운영자·동기화 권한 지정, 사원번호 변경은 운영자만 할 수 있어요';
  end if;
  if new.team_id is distinct from old.team_id and not app.is_bm()
     and not (old.active = false and old.approved_at is null and old.id = auth.uid()) then   -- 승인 전 본인은 신청 팀을 고칠 수 있음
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
create trigger guard_profile before update on public.profiles for each row execute function app.guard_profile();

-- ---------------------------------------------------------------- 행 단위 보안 (RLS)
alter table public.teams              enable row level security;
alter table public.profiles           enable row level security;
alter table public.customers          enable row level security;
alter table public.policies           enable row level security;
alter table public.sales_entries      enable row level security;
alter table public.deliveries         enable row level security;
alter table public.prospects          enable row level security;
alter table public.claims             enable row level security;
alter table public.insurer_claim_info enable row level security;
alter table public.member_settings    enable row level security;
alter table public.branch_settings    enable row level security;
alter table public.audit_log          enable row level security;

-- 비로그인(anon)은 아무 권한 없음
revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke insert, update, delete on public.audit_log from authenticated;

-- 팀
create policy teams_read  on public.teams for select to authenticated using (true);
create policy teams_admin on public.teams for all    to authenticated using (app.is_bm()) with check (app.is_bm());

-- 사용자: 본인·관리자(BM 전체, SM 자기 팀)만 보기 / 본인·관리자 수정(세부 제한은 guard_profile)
--         가입 신청은 본인이(승인 대기로 들어감) / 삭제는 운영자만
-- 가입 화면에서 팀 목록을 보여 주려고 팀 이름은 로그인한 누구나(승인 전 포함) 볼 수 있음
create policy profiles_read   on public.profiles for select to authenticated using (id = auth.uid() or app.can_see(id));
create policy profiles_update on public.profiles for update to authenticated using (id = auth.uid() or app.can_see(id)) with check (id = auth.uid() or app.can_see(id));
create policy profiles_insert on public.profiles for insert to authenticated with check (id = auth.uid() or app.is_owner());
create policy profiles_delete on public.profiles for delete to authenticated using (app.is_owner());

-- 담당자 기준 표들: 보기·쓰기 모두 can_see(담당자)
create policy customers_all on public.customers for all to authenticated
  using (app.can_see(owner_id)) with check (app.can_see(owner_id));
create policy sales_all on public.sales_entries for all to authenticated
  using (app.can_see(member_id)) with check (app.can_see(member_id));
create policy deliveries_all on public.deliveries for all to authenticated
  using (app.can_see(member_id)) with check (app.can_see(member_id));
create policy prospects_all on public.prospects for all to authenticated
  using (app.can_see(owner_id)) with check (app.can_see(owner_id));
create policy claims_all on public.claims for all to authenticated
  using (app.can_see(owner_id)) with check (app.can_see(owner_id));
create policy msettings_all on public.member_settings for all to authenticated
  using (app.can_see(member_id)) with check (app.can_see(member_id));

-- 계약(에즈): 담당 FC·모집인·SM·BM 보기 / 쓰기는 동기화 권한자(총무·운영자)만
create policy policies_read  on public.policies for select to authenticated
  using (app.can_see(owner_id) or app.can_see(recruiter_id));
create policy policies_write on public.policies for all to authenticated
  using (app.can_sync()) with check (app.can_sync());
-- 동기화 권한자는 에즈 계약 연결(실적 입력 ↔ 에즈 계약)을 위해 실적 입력의 policy_id 만 바꿀 수 있음
create or replace function app.link_sales(p_entry uuid, p_policy uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  update public.sales_entries set policy_id = p_policy where id = p_entry;
end $$;
grant execute on function app.link_sales(uuid, uuid) to authenticated;

-- 보험사 청구 정보: 모두 읽기, BM 이상 쓰기 / 지점(사이트) 설정: 모두 읽기, 운영자만 쓰기
create policy insurer_read  on public.insurer_claim_info for select to authenticated using (app.is_member());
create policy insurer_write on public.insurer_claim_info for all    to authenticated using (app.is_bm()) with check (app.is_bm());
create policy bset_read     on public.branch_settings    for select to authenticated using (app.is_member());
create policy bset_write    on public.branch_settings    for all    to authenticated using (app.is_owner()) with check (app.is_owner());

-- 접근 기록: 운영자·BM만 보기
create policy audit_read on public.audit_log for select to authenticated using (app.is_bm());
