-- 048: 확인 받기 (서정원 2026-12-04)
--  "총무·비서가 전체 공지나 취합을 올리면 영업조직 전체에 알림, 공지마다 '확인함' 버튼,
--   안 누른 사람은 그 팀 SM에게 팀원별로 보이게. 해피콜도 똑같이. 확인 요청은 해당자가 꼭 확인하게."
--  "2팀 FC에게 총무가 무언가를 보내면 2팀 SM에게도 알림" (알림 쪽은 daily-notify)
--  · 누가 언제 확인했는지 남김: notice_acks.acked_at / staff_request_items.seen_at·done_at / happycalls.seen_at
--  · 안 한 사람은 FC 홈 맨 위 '꼭 확인해 주세요'에 고정(못 접음) + 평일·토 아침 9시 10분 다시 알림
--  · 비서도 공지·취합·확인 요청·해피콜을 올릴 수 있게 (app.can_staff)

create or replace function app.can_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select app.can_sync() or app.is_bm() or app.is_secretary()
$$;
grant execute on function app.can_staff() to authenticated;

-- ===================================================================== 공지: 확인함
alter table public.notices add column if not exists need_ack boolean not null default false;   -- 확인 받기 (공지 기본 켬, 패치노트 끔)
drop policy if exists notices_staff on public.notices;
create policy notices_staff on public.notices for all to authenticated
  using ((app.can_sync() or app.is_secretary()) and kind = 'notice' and author_id = auth.uid())
  with check ((app.can_sync() or app.is_secretary()) and kind = 'notice' and author_id = auth.uid());

create table if not exists public.notice_acks (
  notice_id  uuid not null references public.notices(id) on delete cascade,
  member_id  uuid not null references public.profiles(id) on delete cascade,
  acked_at   timestamptz not null default now(),
  primary key (notice_id, member_id)
);
alter table public.notice_acks enable row level security;
grant select on public.notice_acks to authenticated;
grant select on public.notice_acks to service_role;
drop policy if exists notice_acks_read on public.notice_acks;
create policy notice_acks_read on public.notice_acks for select to authenticated
  using (member_id = auth.uid() or app.can_staff() or app.can_see(member_id));

create or replace function public.notice_ack(p_id uuid) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare n record; t timestamptz;
begin
  select * into n from public.notices where id = p_id;
  if not found or not app.notice_visible(n.audience) then raise exception '공지를 찾지 못했어요'; end if;
  insert into public.notice_acks (notice_id, member_id) values (p_id, auth.uid()) on conflict do nothing;
  select acked_at into t from public.notice_acks where notice_id = p_id and member_id = auth.uid();
  return t;
end $$;
revoke execute on function public.notice_ack(uuid) from public, anon;
grant execute on function public.notice_ack(uuid) to authenticated;

-- ===================================================================== 취합·확인 요청: 확인 기록
alter table public.staff_request_items add column if not exists seen_at timestamptz;   -- 처음 확인(열어 봄 · '확인함' · 신청)
alter table public.staff_request_items add column if not exists done_at timestamptz;   -- 확인 요청 '완료했어요'
alter table public.staff_request_items drop constraint if exists staff_request_items_status_check;
alter table public.staff_request_items add constraint staff_request_items_status_check check (status in ('todo', 'done', 'applied', 'cancelled', 'seen'));   -- seen = 취합 '확인함(해당 없음)'

-- 본인: 취합은 '확인함(신청 안 함)', 확인 요청은 '봤어요' 기록 (상태는 그대로 할 일)
create or replace function public.staff_req_seen(p_req uuid) returns void
language plpgsql security definer set search_path = public as $$
declare q record;
begin
  select * into q from public.staff_requests where id = p_req;
  if not found then raise exception '요청을 찾지 못했어요'; end if;
  if q.kind = 'collect' then
    if not app.notice_visible(q.audience) then raise exception '대상이 아니에요'; end if;
    insert into public.staff_request_items as i (request_id, member_id, status, seen_at, updated_at) values (p_req, auth.uid(), 'seen', now(), now())
    on conflict (request_id, member_id) do update set status = case when i.status = 'cancelled' then 'seen' else i.status end, seen_at = coalesce(i.seen_at, now()), updated_at = now();
  else
    update public.staff_request_items set seen_at = coalesce(seen_at, now()) where request_id = p_req and member_id = auth.uid();
  end if;
end $$;
revoke execute on function public.staff_req_seen(uuid) from public, anon;
grant execute on function public.staff_req_seen(uuid) to authenticated;

-- ===================================================================== 해피콜: 확인함
alter table public.happycalls add column if not exists seen_at timestamptz;
drop policy if exists happycalls_read on public.happycalls;
create policy happycalls_read on public.happycalls for select to authenticated
  using (app.can_staff() or (member_id is not null and app.can_see(member_id)));
create or replace function public.happycall_seen(p_insurer text default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.happycalls set seen_at = now() where member_id = auth.uid() and status = 'open' and seen_at is null and (p_insurer is null or insurer = p_insurer);
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function public.happycall_seen(text) from public, anon;
grant execute on function public.happycall_seen(text) to authenticated;

-- ===================================================================== 비서도 취합·확인 요청·해피콜 (권한만 넓힘, 나머지는 044·030 그대로)
drop policy if exists staff_requests_read on public.staff_requests;
create policy staff_requests_read on public.staff_requests for select to authenticated using (
  app.can_staff()
  or (kind = 'collect' and app.notice_visible(audience))
  or (kind = 'check' and exists (select 1 from public.staff_request_items i where i.request_id = staff_requests.id and app.can_see(i.member_id))));
drop policy if exists staff_request_items_read on public.staff_request_items;
create policy staff_request_items_read on public.staff_request_items for select to authenticated
  using (app.can_staff() or app.can_see(member_id));

create or replace function public.staff_req_create(p jsonb, p_lines jsonb default '[]'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare rid uuid; r jsonb; mid uuid; n int := 0; unmatched jsonb := '[]'::jsonb; nm text; emp text;
begin
  if not (app.can_staff()) then raise exception '총무·비서·운영자·지점장만 만들 수 있어요'; end if;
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

create or replace function public.staff_req_add(p_req uuid, p_member uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_staff()) then raise exception '권한이 없어요'; end if;
  insert into public.staff_request_items (request_id, member_id, note) values (p_req, p_member, p_note) on conflict (request_id, member_id) do nothing;
end $$;

create or replace function public.staff_req_apply(p_req uuid, p_on boolean, p_choice text default null, p_member uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare q record; who uuid := coalesce(p_member, auth.uid()); boss boolean := app.can_staff();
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

create or replace function public.staff_req_done(p_req uuid, p_member uuid, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_see(p_member) or app.can_staff()) then raise exception '권한이 없어요'; end if;
  update public.staff_request_items set status = case when p_done then 'done' else 'todo' end, updated_at = now(), done_at = case when p_done then now() end, seen_at = coalesce(seen_at, now())
   where request_id = p_req and member_id = p_member and status in ('todo', 'done');
end $$;

create or replace function public.staff_req_close(p_req uuid, p_close boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_staff()) then raise exception '권한이 없어요'; end if;
  update public.staff_requests set closed_at = case when p_close then now() end where id = p_req;
end $$;

create or replace function public.staff_req_delete(p_req uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_staff()) then raise exception '권한이 없어요'; end if;
  delete from public.staff_requests where id = p_req;
end $$;

create or replace function public.happycall_upload(p_insurer text, p_deadline timestamptz, p_memo text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; pol_id uuid; mid uuid; was boolean; n_new int := 0; n_keep int := 0; n_clear int := 0; unmatched jsonb := '[]'::jsonb; nos text[] := '{}'; pno text; ins text := trim(p_insurer);
begin
  if not (app.can_staff()) then raise exception '총무·비서·운영자·지점장만 올릴 수 있어요'; end if;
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

create or replace function public.happycall_assign(p_id uuid, p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_staff()) then raise exception '권한이 없어요'; end if;
  update public.happycalls set member_id = p_member where id = p_id;
end $$;

create or replace function public.happycall_mark(p_id uuid, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare h record;
begin
  select * into h from public.happycalls where id = p_id;
  if not found or not (app.can_see(h.member_id) or app.can_staff()) then raise exception '권한이 없어요'; end if;
  if h.status = 'cleared' then return; end if;
  update public.happycalls set status = case when p_done then 'self_done' else 'open' end, self_done_at = case when p_done then now() end, seen_at = coalesce(seen_at, now()) where id = p_id;
end $$;

create or replace function public.staff_people() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when app.can_staff() then coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'grade', p.grade, 'team_id', p.team_id, 'emp_no', p.emp_no) order by p.name), '[]'::jsonb) else '[]'::jsonb end
  from public.profiles p where p.active and p.grade <> '스태프'
$$;

-- ===================================================================== 확인 현황 (누가 아직 안 했나)
--  영업조직 = 활성 FC·ASM·SM. 공지는 확인 받기 켠 것 14일, 취합은 마감 전(또는 마감 없음) 30일, 확인 요청은 미완료, 해피콜은 미완료
--  p_member null: 보는 사람 기준 (SM = 자기 팀, 총무·비서·지점장·운영자 = 전체). 값이 있으면 그 사람 본인 것만 (FC 홈)
create or replace function app.ack_items(p_only uuid default null, p_team uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with ppl as (
    select p.id, p.name, p.team_id, p.grade from public.profiles p
     where p.active and p.grade in ('FC', 'ASM', 'SM') and (p_only is null or p.id = p_only) and (p_team is null or p.team_id = p_team)),
  nt as (
    select n.id, n.title, n.created_at, n.audience from public.notices n
     where n.kind = 'notice' and n.need_ack and n.created_at > now() - interval '14 days'),
  nt_p as (
    select 'notice'::text as type, n.id::text as id, n.title, n.created_at, null::timestamptz as deadline, p.id as member_id, a.acked_at as at
      from nt n join ppl p on (n.audience = 'all' or (n.audience = 'managers' and p.grade = 'SM') or (n.audience like 'team:%' and p.team_id::text = substr(n.audience, 6)))
      left join public.notice_acks a on a.notice_id = n.id and a.member_id = p.id),
  cq as (
    select q.* from public.staff_requests q
     where q.kind = 'collect' and q.closed_at is null and (q.deadline is null or q.deadline > now()) and q.created_at > now() - interval '30 days'),
  cq_p as (
    select 'collect', q.id::text, q.title, q.created_at, q.deadline, p.id,
           coalesce(case when i.status in ('applied', 'seen') then coalesce(i.seen_at, i.updated_at) end,
                    (select min(ap.created_at) from public.appointees ap where ap.round_id = q.id and ap.introducer_id = p.id))
      from cq q join ppl p on (q.audience = 'all' or (q.audience = 'managers' and p.grade = 'SM') or (q.audience like 'team:%' and p.team_id::text = substr(q.audience, 6)))
      left join public.staff_request_items i on i.request_id = q.id and i.member_id = p.id),
  ck_p as (
    select 'check', q.id::text, q.title, q.created_at, q.deadline, p.id, i.done_at
      from public.staff_requests q join public.staff_request_items i on i.request_id = q.id join ppl p on p.id = i.member_id
     where q.kind = 'check' and q.closed_at is null and i.status in ('todo', 'done') and (i.status = 'todo' or i.done_at > now() - interval '3 days')),
  hc_p as (
    select 'hc', 'hc:' || h.insurer, h.insurer || ' 해피콜 미완료', min(h.first_seen), min(h.deadline), p.id,
           case when bool_and(h.seen_at is not null) then max(h.seen_at) end
      from public.happycalls h join ppl p on p.id = h.member_id
     where h.status = 'open' group by h.insurer, p.id),
  allp as (select * from nt_p union all select * from cq_p union all select * from ck_p union all select * from hc_p)
  select coalesce(jsonb_agg(jsonb_build_object('type', type, 'id', id, 'title', title, 'created_at', created_at, 'deadline', deadline, 'member_id', member_id, 'at', at)), '[]'::jsonb)
    from allp
$$;
revoke execute on function app.ack_items(uuid, uuid) from public, anon, authenticated;

-- 본인 것 (FC·SM 홈 '꼭 확인해 주세요')
create or replace function public.my_acks() returns jsonb
language sql stable security definer set search_path = public as $$ select app.ack_items(auth.uid(), null) $$;
revoke execute on function public.my_acks() from public, anon;
grant execute on function public.my_acks() to authenticated;

-- 확인 현황판: SM = 자기 팀만, 총무·비서·지점장·운영자 = 전체(팀 고르기). 그 밖에는 빈 목록
create or replace function public.ack_board(p_team uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me record;
begin
  select * into me from public.profiles where id = auth.uid() and active;
  if not found then return '[]'::jsonb; end if;
  if app.can_staff() then return app.ack_items(null, p_team); end if;
  if me.grade = 'SM' and me.team_id is not null then return app.ack_items(null, me.team_id); end if;
  return '[]'::jsonb;
end $$;
revoke execute on function public.ack_board(uuid) from public, anon;
grant execute on function public.ack_board(uuid) to authenticated;

-- 아침 다시 알림용 (daily-notify, service_role): 사람별 아직 안 한 것
create or replace function public.ack_pending_all() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(app.ack_items(null, null)) x where x->>'at' is null
$$;
revoke execute on function public.ack_pending_all() from public, anon, authenticated;
grant execute on function public.ack_pending_all() to service_role;

-- 매일(일요일 빼고) 09:10 한국 = 00:10 UTC: SM에게 우리 팀 미확인 요약
select cron.unschedule(jobname) from cron.job where jobname = 'pf_ack_remind';
select cron.schedule('pf_ack_remind', '10 0 * * 1-6', $$select app.call_daily_notify('ack_remind')$$);
-- 평일 9:00~18:50 한국(= 00:00~09:50 UTC) 10분마다: 확인 안 한 사람 폰 다시 울리기, 확인하면 멈춤 (서정원 2026-12-04)
select cron.unschedule(jobname) from cron.job where jobname = 'pf_ack_ring';
select cron.schedule('pf_ack_ring', '*/10 0-9 * * 1-5', $$select app.call_daily_notify('ack_ring')$$);
