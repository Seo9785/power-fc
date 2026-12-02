-- 030: 공지·업데이트 + 해피콜(모니터링) 미완료 관리
--  [공지] notices: 패치노트(kind='patch', 배포 때 함께 올림) + 공지(kind='notice', 운영자·지점장이 앱에서 씀)
--         audience: 'all' 전원 / 'managers' SM·지점장·운영자·총무 / 'team:<uuid>' 그 팀(+관리자)
--         앱을 열면 아직 안 본 최신 패치노트가 팝업으로 한 번 뜸 (본 기록은 폰 브라우저에 저장)
--  [해피콜] 총무가 보험사 '해피콜 미완료 리스트'(엑셀 표)를 붙여넣어 올림
--         → 증권번호로 계약을 찾아 모집 FC에게 배정(없으면 모집FC 이름으로) · FC 폰 알림 · 홈/계약관리 할 일
--         → FC가 '완료했어요' 표시, 다음에 올린 리스트에서 빠지면 '해소'(확인 끝) · SM은 팀원 진행 확인

-- ===================================================================== 공지
create table if not exists public.notices (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null default 'notice' check (kind in ('patch', 'notice')),
  version    text,                                   -- 패치노트 버전 (예: v5.1)
  title      text not null,
  body       text not null default '',               -- 줄마다 한 항목. 'NEW ', 'UP ', 'FIX ' 로 시작하면 배지
  link       text,                                   -- 자세히 보기 (슬라이드 등)
  audience   text not null default 'all' check (audience in ('all', 'managers') or audience like 'team:%'),
  pinned     boolean not null default false,
  author_id  uuid references public.profiles(id),
  pushed_at  timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notices_created on public.notices (created_at desc);
alter table public.notices enable row level security;
grant select, insert, update, delete on public.notices to authenticated;

create or replace function app.notice_visible(aud text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles me where me.id = auth.uid() and me.active and (
    aud = 'all'
    or me.is_owner or me.grade = 'BM'
    or (aud = 'managers' and (me.grade in ('SM', '스태프') or me.can_sync))
    or (aud like 'team:%' and me.team_id::text = substr(aud, 6))))
$$;
drop policy if exists notices_read on public.notices;
create policy notices_read on public.notices for select to authenticated using (app.notice_visible(audience));
drop policy if exists notices_write on public.notices;
create policy notices_write on public.notices for all to authenticated using (app.is_bm()) with check (app.is_bm());

-- ===================================================================== 해피콜
create table if not exists public.happycalls (
  id            uuid primary key default gen_random_uuid(),
  insurer       text not null,                       -- 보험사 (리스트 단위)
  policy_no     text not null,
  app_no        text,                                -- 청약서번호
  fc_name       text,                                -- 리스트의 모집FC
  member_id     uuid references public.profiles(id) on delete set null,   -- 배정된 FC
  policy_id     uuid references public.policies(id) on delete set null,
  contract_date date,
  contractor    text,
  insured       text,
  c_result      text,                                -- 계약자 모니터링 결과 (보완요청/모니터링미시도/정상)
  i_result      text,                                -- 피보험자 모니터링 결과
  product       text,
  deadline      timestamptz,                         -- 마감 (예: 12/11 18시)
  memo          text,                                -- 리스트 안내문 (인콜 번호·시간 등)
  status        text not null default 'open' check (status in ('open', 'self_done', 'cleared')),
  self_done_at  timestamptz,                         -- FC가 '완료했어요' 누른 시각
  cleared_at    timestamptz,                         -- 새 리스트에서 빠진 시각 (확인 끝)
  first_seen    timestamptz not null default now(),
  last_seen     timestamptz not null default now(),
  uploaded_by   uuid references public.profiles(id),
  unique (insurer, policy_no)
);
create index if not exists happycalls_member on public.happycalls (member_id, status);
alter table public.happycalls enable row level security;
grant select on public.happycalls to authenticated;
drop policy if exists happycalls_read on public.happycalls;
create policy happycalls_read on public.happycalls for select to authenticated
  using (app.can_sync() or app.is_bm() or (member_id is not null and app.can_see(member_id)));

-- 총무·운영자·지점장: 리스트 올리기. 같은 보험사의 지난 리스트에 있었는데 이번에 빠진 건 → 해소
--  p_rows: [{"policy_no","app_no","fc_name","contract_date","contractor","insured","c_result","i_result","product"}]
create or replace function public.happycall_upload(p_insurer text, p_deadline timestamptz, p_memo text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; pol_id uuid; mid uuid; was boolean; n_new int := 0; n_keep int := 0; n_clear int := 0; unmatched jsonb := '[]'::jsonb; nos text[] := '{}'; pno text; ins text := trim(p_insurer);
begin
  if not (app.can_sync() or app.is_bm()) then raise exception '총무·운영자·지점장만 올릴 수 있어요'; end if;
  if ins = '' or jsonb_typeof(p_rows) <> 'array' then raise exception '보험사와 표가 필요해요'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    pno := regexp_replace(coalesce(r->>'policy_no', ''), '\s', '', 'g');
    if pno = '' then continue; end if;
    nos := nos || pno;
    pol_id := null; mid := null;
    select id, recruiter_id into pol_id, mid from public.policies p where replace(p.policy_no, ' ', '') = pno order by (p.insurer ilike '%' || left(ins, 2) || '%') desc limit 1;
    if mid is null and coalesce(r->>'fc_name', '') <> '' then
      select id into mid from public.profiles where active and name = trim(r->>'fc_name') and (select count(*) from public.profiles x where x.active and x.name = trim(r->>'fc_name')) = 1;
    end if;
    if mid is null then unmatched := unmatched || jsonb_build_object('policy_no', pno, 'fc_name', r->>'fc_name'); end if;
    select exists (select 1 from public.happycalls where insurer = ins and policy_no = pno and status <> 'cleared') into was;
    insert into public.happycalls as h (insurer, policy_no, app_no, fc_name, member_id, policy_id, contract_date, contractor, insured, c_result, i_result, product, deadline, memo, uploaded_by)
    values (ins, pno, r->>'app_no', r->>'fc_name', mid, pol_id, nullif(r->>'contract_date', '')::date, r->>'contractor', r->>'insured', r->>'c_result', r->>'i_result', r->>'product', p_deadline, p_memo, auth.uid())
    on conflict (insurer, policy_no) do update set
      app_no = excluded.app_no, fc_name = excluded.fc_name, member_id = coalesce(excluded.member_id, h.member_id), policy_id = coalesce(excluded.policy_id, h.policy_id),
      contract_date = excluded.contract_date, contractor = excluded.contractor, insured = excluded.insured, c_result = excluded.c_result, i_result = excluded.i_result,
      product = excluded.product, deadline = excluded.deadline, memo = excluded.memo, last_seen = now(), uploaded_by = auth.uid(),
      status = case when h.status = 'cleared' then 'open' else h.status end, cleared_at = null;
    if was then n_keep := n_keep + 1; else n_new := n_new + 1; end if;
  end loop;
  update public.happycalls set status = 'cleared', cleared_at = now()
    where insurer = ins and status <> 'cleared' and not (policy_no = any (nos));
  get diagnostics n_clear = row_count;
  return jsonb_build_object('rows', coalesce(array_length(nos, 1), 0), 'new', n_new, 'kept', n_keep, 'cleared', n_clear, 'unmatched', unmatched);
end $$;
revoke execute on function public.happycall_upload(text, timestamptz, text, jsonb) from public, anon;
grant execute on function public.happycall_upload(text, timestamptz, text, jsonb) to authenticated;

-- FC(본인)·SM: '완료했어요' 표시 / 취소
create or replace function public.happycall_mark(p_id uuid, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare h record;
begin
  select * into h from public.happycalls where id = p_id;
  if not found or not (app.can_see(h.member_id) or app.can_sync() or app.is_bm()) then raise exception '권한이 없어요'; end if;
  if h.status = 'cleared' then return; end if;
  update public.happycalls set status = case when p_done then 'self_done' else 'open' end, self_done_at = case when p_done then now() end where id = p_id;
end $$;
revoke execute on function public.happycall_mark(uuid, boolean) from public, anon;
grant execute on function public.happycall_mark(uuid, boolean) to authenticated;

-- 배정 안 된 건을 FC에게 직접 배정 (총무·운영자·지점장)
create or replace function public.happycall_assign(p_id uuid, p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_sync() or app.is_bm()) then raise exception '권한이 없어요'; end if;
  update public.happycalls set member_id = p_member where id = p_id;
end $$;
revoke execute on function public.happycall_assign(uuid, uuid) from public, anon;
grant execute on function public.happycall_assign(uuid, uuid) to authenticated;

grant select, update on public.happycalls, public.notices to service_role;

-- 아침 영업방향에 해피콜 넣기: coach_facts 결과에 미완료 수·가장 빠른 마감 추가
create or replace function app.coach_facts_hc(p_member uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('hc_open', count(*) filter (where status = 'open'), 'hc_fix', count(*) filter (where status = 'open' and (c_result like '%보완%' or i_result like '%보완%')),
    'hc_deadline', min(deadline) filter (where status = 'open'))
  from public.happycalls where member_id = p_member
$$;
revoke execute on function app.coach_facts_hc(uuid) from public, anon, authenticated;
create or replace function public.coach_facts_all(p_today date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(app.coach_facts(p.id, p_today) || app.coach_facts_hc(p.id) order by p.name), '[]'::jsonb)
  from public.profiles p where p.active and p.grade in ('FC', 'ASM', 'SM')
$$;
revoke execute on function public.coach_facts_all(date) from public, anon, authenticated;
grant execute on function public.coach_facts_all(date) to service_role;
create or replace function public.team_coach(p_day date, p_team uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(app.coach_facts(p.id, p_day) || app.coach_facts_hc(p.id) order by (p.grade = 'SM') desc, p.name), '[]'::jsonb)
  from public.profiles p
  where p.active and p.grade in ('FC', 'ASM', 'SM') and app.can_see(p.id)
    and (p_team is null or p.team_id = p_team)
    and (app.is_bm() or p.team_id = (select team_id from public.profiles where id = auth.uid()))
$$;
revoke execute on function public.team_coach(date, uuid) from public, anon;
grant execute on function public.team_coach(date, uuid) to authenticated;

-- 첫 패치노트
insert into public.notices (kind, version, title, body, link, audience, pinned)
select 'patch', 'v5.1', '12월 2일 업데이트',
'NEW 홈 › 오늘: TA 세기, 오늘 할 일, 내일 할 일, 하루 마무리
NEW 폰 알림: FC 07·13·18시(+20시), SM 전날 22시 리딩 요약 (주말 포함)
NEW 아침 영업방향 + 오늘의 보험 이슈
NEW SM ‘우리 팀’ · 지점장 ‘지점 관리’ 탭 (리딩·현황·유지율)
UP 계약관리: 계약자·피보험자·증권번호 검색, 모든 계약에 증권번호
UP 미납·실효 중 18회 미만 계약 빨간색 강조
UP 예상 계약: 상품명·초성으로 찾고 CANP 자동 계산',
'https://claude.ai/artifact/Loeyh6Ycr9yCZoyyuXpjTs', 'all', false
where not exists (select 1 from public.notices where kind = 'patch' and version = 'v5.1');
insert into public.notices (kind, version, title, body, audience, created_at)
select 'patch', 'v5.2', '해피콜 미완료 · 공지',
'NEW 해피콜 미완료: 총무님이 올린 리스트가 내 계약관리 › 해피콜과 홈에 떠요. 고객 안내 후 ‘완료했어요’
NEW SM: 우리 팀 › 해피콜에서 팀원별 미완료·완료 확인
NEW 공지·업데이트: 새 버전이 나오면 이렇게 알려 드려요 (내 정보 › 공지·업데이트에 모두 모임)', 'all', now() + interval '1 second'
where not exists (select 1 from public.notices where kind = 'patch' and version = 'v5.2');
