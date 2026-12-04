-- 044: 총무 워크스테이션 (2026-12-04)
--  지점 공지방 카톡 1년치를 보면 총무 일의 대부분이
--   (1) 공지 + 마감 + 명단 취합 (생명시험·생명위촉·손보위촉·연수원·W스킵·서류·행사)
--   (2) 사람별 확인 요청 (이행보증 전자동의·모바일위촉 미인증·비교설명확인서·서류 미제출)
--   (3) 보험사 자료 전달 (상품개정·인수기준·청약서 개정·금리표)
--  → 공지 쓰기를 총무에게 열고, 취합·확인 요청(staff_requests) 과 보험사 자료실(insurer_docs) 추가.
--  개인정보(주민번호·연락처 등)와 위촉 서류는 여기에 받지 않음 (비서 워크스테이션 몫).

-- ===================================================================== 공지: 총무도 쓰기
--  총무(can_sync)는 공지(kind 'notice')만. 패치노트는 운영자·지점장만. 지우기는 본인이 쓴 것만.
drop policy if exists notices_write on public.notices;
drop policy if exists notices_bm on public.notices;
create policy notices_bm on public.notices for all to authenticated using (app.is_bm()) with check (app.is_bm());
drop policy if exists notices_staff on public.notices;
create policy notices_staff on public.notices for all to authenticated
  using (app.can_sync() and kind = 'notice' and author_id = auth.uid())
  with check (app.can_sync() and kind = 'notice' and author_id = auth.uid());

-- 총무가 생명·손해 중 어디 담당인지 (공지 서명·오늘 화면 기본값). null = 둘 다
alter table public.profiles add column if not exists staff_line text check (staff_line in ('생명', '손해'));

-- ===================================================================== 취합·확인 요청
--  kind 'collect': 신청 받기. 대상(audience) 누구나 앱에서 '신청'(차수 고르기 가능) → 마감 뒤 명단 복사
--  kind 'check'  : 사람별 확인 요청. 총무가 사번·이름 명단을 붙여넣음 → 그 사람에게만 뜸 → '완료했어요'
create table if not exists public.staff_requests (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('collect', 'check')),
  category    text not null default '기타',          -- 생명시험 / 생명위촉 / 손보위촉 / 연수원 / W스킵 / 서류 / 행사 / 이행보증 / 모바일위촉 인증 / 비교설명확인서 / 기타
  line        text check (line in ('생명', '손해')),   -- 담당 (생명총무 / 손해총무)
  title       text not null,
  body        text not null default '',
  choices     text[] not null default '{}',           -- 신청 때 고르는 항목 (예: 5차 12/11, 6차 12/14)
  deadline    timestamptz,
  audience    text not null default 'all' check (audience in ('all', 'managers') or audience like 'team:%'),
  closed_at   timestamptz,                             -- 마감 처리(명단 확정)
  created_by  uuid references public.profiles(id),
  created_at  timestamptz not null default now()
);
create index if not exists staff_requests_created on public.staff_requests (created_at desc);

create table if not exists public.staff_request_items (
  request_id  uuid not null references public.staff_requests(id) on delete cascade,
  member_id   uuid not null references public.profiles(id) on delete cascade,
  status      text not null default 'todo' check (status in ('todo', 'done', 'applied', 'cancelled')),
  choice      text,                                    -- 고른 항목
  note        text,                                    -- 한 줄 메모 (명단의 사유·건수 등, 개인정보 적지 않기)
  updated_at  timestamptz not null default now(),
  primary key (request_id, member_id)
);
create index if not exists staff_request_items_member on public.staff_request_items (member_id, status);

alter table public.staff_requests enable row level security;
alter table public.staff_request_items enable row level security;
grant select on public.staff_requests, public.staff_request_items to authenticated;
grant select, update on public.staff_requests, public.staff_request_items to service_role;

-- 요청: 신청 받기는 대상자 전원, 확인 요청은 명단에 든 사람(+볼 수 있는 SM)과 총무·관리자
drop policy if exists staff_requests_read on public.staff_requests;
create policy staff_requests_read on public.staff_requests for select to authenticated using (
  app.can_sync() or app.is_bm()
  or (kind = 'collect' and app.notice_visible(audience))
  or (kind = 'check' and exists (select 1 from public.staff_request_items i where i.request_id = staff_requests.id and app.can_see(i.member_id))));
drop policy if exists staff_request_items_read on public.staff_request_items;
create policy staff_request_items_read on public.staff_request_items for select to authenticated
  using (app.can_sync() or app.is_bm() or app.can_see(member_id));

-- 총무·운영자·지점장: 요청 만들기. p_lines = [{"emp_no","name","note"}] (확인 요청 명단). 못 찾은 줄은 돌려줌
create or replace function public.staff_req_create(p jsonb, p_lines jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rid uuid; r jsonb; mid uuid; n int := 0; unmatched jsonb := '[]'::jsonb; nm text; emp text;
begin
  if not (app.can_sync() or app.is_bm()) then raise exception '총무·운영자·지점장만 만들 수 있어요'; end if;
  if coalesce(trim(p->>'title'), '') = '' then raise exception '제목이 필요해요'; end if;
  insert into public.staff_requests (kind, category, line, title, body, choices, deadline, audience, created_by)
  values (p->>'kind', coalesce(nullif(p->>'category', ''), '기타'), nullif(p->>'line', ''), trim(p->>'title'), coalesce(p->>'body', ''),
    coalesce((select array_agg(trim(x)) from jsonb_array_elements_text(coalesce(p->'choices', '[]'::jsonb)) x where trim(x) <> ''), '{}'),
    nullif(p->>'deadline', '')::timestamptz, coalesce(nullif(p->>'audience', ''), 'all'), auth.uid())
  returning id into rid;
  if p->>'kind' = 'check' then
    for r in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
      emp := regexp_replace(coalesce(r->>'emp_no', ''), '\D', '', 'g'); nm := trim(coalesce(r->>'name', '')); mid := null;
      if emp <> '' then select id into mid from public.profiles where active and emp_no = emp; end if;
      if mid is null and nm <> '' then
        select id into mid from public.profiles where active and name = nm and (select count(*) from public.profiles x where x.active and x.name = nm) = 1;
      end if;
      if mid is null then unmatched := unmatched || jsonb_build_object('emp_no', emp, 'name', nm); continue; end if;
      insert into public.staff_request_items (request_id, member_id, note) values (rid, mid, nullif(trim(coalesce(r->>'note', '')), ''))
      on conflict (request_id, member_id) do update set note = excluded.note;
      n := n + 1;
    end loop;
  end if;
  return jsonb_build_object('id', rid, 'matched', n, 'unmatched', unmatched);
end $$;
revoke execute on function public.staff_req_create(jsonb, jsonb) from public, anon;
grant execute on function public.staff_req_create(jsonb, jsonb) to authenticated;

-- 확인 요청에 사람 추가 (명단에서 못 찾은 사람을 총무가 골라 넣기)
create or replace function public.staff_req_add(p_req uuid, p_member uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_sync() or app.is_bm()) then raise exception '권한이 없어요'; end if;
  insert into public.staff_request_items (request_id, member_id, note) values (p_req, p_member, p_note) on conflict (request_id, member_id) do nothing;
end $$;
revoke execute on function public.staff_req_add(uuid, uuid, text) from public, anon;
grant execute on function public.staff_req_add(uuid, uuid, text) to authenticated;

-- 본인: 신청 / 신청 취소 (마감 전, 마감 처리 전). 총무·관리자는 p_member로 대신 넣고 뺄 수 있음
create or replace function public.staff_req_apply(p_req uuid, p_on boolean, p_choice text default null, p_member uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare q record; who uuid := coalesce(p_member, auth.uid()); boss boolean := app.can_sync() or app.is_bm();
begin
  select * into q from public.staff_requests where id = p_req;
  if not found or q.kind <> 'collect' then raise exception '신청 받는 글이 아니에요'; end if;
  if who <> auth.uid() and not boss then raise exception '권한이 없어요'; end if;
  if not boss and (q.closed_at is not null or (q.deadline is not null and q.deadline < now())) then raise exception '마감됐어요. 총무님께 말씀해 주세요'; end if;
  if not boss and not app.notice_visible(q.audience) then raise exception '대상이 아니에요'; end if;
  if p_choice is not null and cardinality(q.choices) > 0 and not (p_choice = any (q.choices)) then raise exception '고를 수 없는 항목이에요'; end if;
  insert into public.staff_request_items as i (request_id, member_id, status, choice, updated_at)
  values (p_req, who, case when p_on then 'applied' else 'cancelled' end, p_choice, now())
  on conflict (request_id, member_id) do update set status = excluded.status, choice = coalesce(excluded.choice, i.choice), updated_at = now();
end $$;
revoke execute on function public.staff_req_apply(uuid, boolean, text, uuid) from public, anon;
grant execute on function public.staff_req_apply(uuid, boolean, text, uuid) to authenticated;

-- 본인·SM·총무: 확인 요청 '완료했어요' / 되돌리기
create or replace function public.staff_req_done(p_req uuid, p_member uuid, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_see(p_member) or app.can_sync() or app.is_bm()) then raise exception '권한이 없어요'; end if;
  update public.staff_request_items set status = case when p_done then 'done' else 'todo' end, updated_at = now()
   where request_id = p_req and member_id = p_member and status in ('todo', 'done');
end $$;
revoke execute on function public.staff_req_done(uuid, uuid, boolean) from public, anon;
grant execute on function public.staff_req_done(uuid, uuid, boolean) to authenticated;

-- 총무·관리자: 마감 처리(명단 확정) / 다시 열기 / 지우기
create or replace function public.staff_req_close(p_req uuid, p_close boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_sync() or app.is_bm()) then raise exception '권한이 없어요'; end if;
  update public.staff_requests set closed_at = case when p_close then now() end where id = p_req;
end $$;
revoke execute on function public.staff_req_close(uuid, boolean) from public, anon;
grant execute on function public.staff_req_close(uuid, boolean) to authenticated;
create or replace function public.staff_req_delete(p_req uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_sync() or app.is_bm()) then raise exception '권한이 없어요'; end if;
  delete from public.staff_requests where id = p_req;
end $$;
revoke execute on function public.staff_req_delete(uuid) from public, anon;
grant execute on function public.staff_req_delete(uuid) to authenticated;

-- ===================================================================== 보험사 자료실
--  상품개정·인수기준·청약서 개정·금리표·직업등급 등. 파일은 Storage 'staff-docs' (비공개), 볼 때 서명 URL
create table if not exists public.insurer_docs (
  id           uuid primary key default gen_random_uuid(),
  insurer      text not null,
  kind         text not null default '공지' check (kind in ('상품개정', '인수기준', '청약서', '금리표', '직업등급', '공지', '기타')),
  title        text not null,
  body         text not null default '',
  storage_path text,
  file_name    text,
  mime         text,
  valid_from   date,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now()
);
create index if not exists insurer_docs_ins on public.insurer_docs (insurer, created_at desc);
alter table public.insurer_docs enable row level security;
grant select, insert, update, delete on public.insurer_docs to authenticated;
drop policy if exists insurer_docs_read on public.insurer_docs;
create policy insurer_docs_read on public.insurer_docs for select to authenticated using (app.is_member() or app.can_sync());
drop policy if exists insurer_docs_write on public.insurer_docs;
create policy insurer_docs_write on public.insurer_docs for all to authenticated using (app.can_sync() or app.is_bm()) with check (app.can_sync() or app.is_bm());

insert into storage.buckets (id, name, public) values ('staff-docs', 'staff-docs', false) on conflict (id) do nothing;
drop policy if exists staffdocs_read on storage.objects;
create policy staffdocs_read on storage.objects for select to authenticated
  using (bucket_id = 'staff-docs' and (app.is_member() or app.can_sync()));
drop policy if exists staffdocs_write on storage.objects;
create policy staffdocs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-docs' and (app.can_sync() or app.is_bm()));
drop policy if exists staffdocs_delete on storage.objects;
create policy staffdocs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'staff-docs' and (app.can_sync() or app.is_bm()));

-- ===================================================================== 총무용 사람 목록
--  profiles 읽기 정책은 본인·관리 대상만이라 총무는 다른 사람을 못 봄 → 이름·팀·직급·사번만 돌려주는 함수
create or replace function public.staff_people() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when app.can_sync() or app.is_bm() then coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'grade', p.grade, 'team_id', p.team_id, 'emp_no', p.emp_no) order by p.name), '[]'::jsonb) else '[]'::jsonb end
  from public.profiles p where p.active and p.grade <> '스태프'
$$;
revoke execute on function public.staff_people() from public, anon;
grant execute on function public.staff_people() to authenticated;

-- ===================================================================== 총무 = 지점 전체 보기 (서정원 2026-12-04 역할 기준)
--  총무 2명: 본사·원수사와 지점 소통·공지, 계약관리·변경·유지, 신입 시험 신청·관리, 위촉 업무
--  → 비서처럼 can_see로 지점 전체 계약을 봄. 가망고객·하루기록 등은 043의 can_see_core 그대로(못 봄)
create or replace function app.is_ops() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and active and grade = '스태프' and can_sync and not coalesce(is_secretary, false))
$$;
grant execute on function app.is_ops() to authenticated;
create or replace function app.can_see(member uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.can_see_core(member) or app.is_secretary() or app.is_ops()
$$;

-- 위촉·시험: 비서가 서류를 받아 확인 → 총무가 검토·본사 제출. 총무도 보고 고침
--  (개인정보 appointee_pii_get 열람 범위는 043 그대로: 비서·운영자·그 팀 SM. 총무 추가는 서정원 결정 대기)
alter table public.appointees add column if not exists round_id uuid references public.staff_requests(id) on delete set null;   -- 어느 취합(차수)에서 왔는지
alter table public.appointees add column if not exists ops_checked_at date;   -- 총무 검토 끝
alter table public.appointees add column if not exists hq_sent_at date;       -- 본사 제출
create or replace function app.can_see_appointee(p_team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_secretary() or app.is_owner() or app.is_ops() or exists (
    select 1 from public.profiles me where me.id = auth.uid() and me.active and me.grade = 'SM'
      and me.team_id is not null and me.team_id = p_team)
$$;
-- 개인정보 열람은 043 범위 그대로 (총무 제외) — 서정원 결정 전까지
create or replace function app.can_read_pii(p_team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app.is_secretary() or app.is_owner() or exists (
    select 1 from public.profiles me where me.id = auth.uid() and me.active and me.grade = 'SM'
      and me.team_id is not null and me.team_id = p_team)
$$;
grant execute on function app.can_read_pii(uuid) to authenticated;
create or replace function public.appointee_pii_get(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a record; e bytea;
begin
  select * into a from public.appointees where id = p_id;
  if not found or not app.can_read_pii(a.team_id) then raise exception '볼 수 있는 권한이 없어요'; end if;
  select enc into e from public.appointee_pii where appointee_id = p_id;
  if e is null then return '{}'::jsonb; end if;
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action)
  values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'appointee_pii', p_id, 'read');
  return extensions.pgp_sym_decrypt(e, (select k from app.pii_key))::jsonb;
end $$;
drop policy if exists ap_write on public.appointees;
create policy ap_write on public.appointees for all to authenticated
  using (app.is_secretary() or app.is_owner() or app.is_ops()) with check (app.is_secretary() or app.is_owner() or app.is_ops());

-- 업무 캘린더 같이 쓰기: kind 'sec'(비서) / 'ops'(총무)
alter table public.sec_events add column if not exists kind text not null default 'sec' check (kind in ('sec', 'ops'));
drop policy if exists se_all on public.sec_events;
create policy se_all on public.sec_events for all to authenticated
  using (app.is_secretary() or app.is_owner() or app.is_ops()) with check (app.is_secretary() or app.is_owner() or app.is_ops());
drop policy if exists sd_all on public.sec_done;
create policy sd_all on public.sec_done for all to authenticated
  using (app.is_secretary() or app.is_owner() or app.is_ops()) with check (app.is_secretary() or app.is_owner() or app.is_ops());
