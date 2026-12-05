-- 042 · 비교확인서(비확서) 미완료 → 담당 FC가 앱에서 전송 요청 (2026-12-04)
--  ① 전용 PC(에즈 총무 아이디)가 에즈 계약목록에서 '비교설명 = N'(미작성)인 살아 있는 계약을 읽어 올림 → cmp_todo
--     증권번호로 앱 계약(policies)과 맞춰 담당 FC에게 배정. 다음 목록에서 빠지면 '확인 끝'
--  ② 담당 FC가 앱에서 고객 휴대폰번호를 넣고 [보내기 요청] → cmp_requests (번호는 PC 공개키로 잠가서만)
--  ③ PC가 한 건씩 에즈 확인서 전송 창(addDocLink)을 채워 [확인서 전송] → 에즈가 고객에게 문자/알림톡을 보냄
--     → 간편확인서 주소(azm.kr 짧은 주소)를 그 FC 폰만 열 수 있게 잠가 돌려줌 (고객이 못 찾을 때 다시 보내는 예비용)
--  · 고객 휴대폰번호는 서버에 읽을 수 있는 글자로 두지 않음. PC가 끝내면(성공·실패) 잠긴 원본도 지움. 요청 줄은 2일 뒤 삭제
--  · 계약자·피보험자 이름·상품·증권번호는 이미 policies 에 있는 수준과 같음
--  · PC 키는 db/040 의 pc_keys 를 같이 씀 (이름 'ez')

create table if not exists public.cmp_todo (
  id            uuid primary key default gen_random_uuid(),
  policy_no     text not null unique,
  insurer       text,
  product       text,
  contract_date date,
  contractor    text,
  insured       text,
  ez_status     text,                                -- 에즈 계약상태 (정상 등)
  docs          text,                                -- 아직 안 된 확인서 (예: 비교설명)
  fc_name       text,                                -- 에즈 모집인
  member_id     uuid references public.profiles(id) on delete set null,   -- 담당 FC
  policy_id     uuid references public.policies(id) on delete set null,
  state         text not null default 'open' check (state in ('open', 'requested', 'sent', 'cleared')),
  sent_at       timestamptz,
  sent_by       uuid references public.profiles(id) on delete set null,
  cleared_at    timestamptz,
  first_seen    timestamptz not null default now(),
  last_seen     timestamptz not null default now()
);
create index if not exists cmp_todo_member on public.cmp_todo (member_id, state);
comment on table public.cmp_todo is '에즈 비교설명 미작성 계약. 전용 PC가 올리고, 다음 목록에서 빠지면 cleared';

alter table public.cmp_todo enable row level security;
drop policy if exists cmp_todo_read on public.cmp_todo;
create policy cmp_todo_read on public.cmp_todo for select to authenticated
  using (app.can_sync() or app.is_bm() or (member_id is not null and app.can_see(member_id)));

-- PC(동기화 권한): 목록 올리기. p_full = true 면 이번 목록에 없는 줄은 '확인 끝'(작성됨·해지 등)
--  p_rows: [{"policy_no","insurer","product","contract_date","contractor","insured","ez_status","docs","fc_name","sent"}]
--  sent = true : 간편확인서 관리에 이미 있는 건(보냈지만 고객이 아직 안 함) → 'sent' 로
create or replace function public.cmp_todo_upload(p_rows jsonb, p_full boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb; pno text; pol_id uuid; mid uuid; was boolean; n_new int := 0; n_keep int := 0; n_clear int := 0; nos text[] := '{}'; unmatched jsonb := '[]'::jsonb;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception '표가 필요해요'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    pno := regexp_replace(coalesce(r->>'policy_no', ''), '\s', '', 'g');
    if pno = '' then continue; end if;
    nos := nos || pno;
    pol_id := null; mid := null;
    select id, coalesce(owner_id, recruiter_id) into pol_id, mid from public.policies p
      where replace(p.policy_no, ' ', '') = pno
      order by (p.insurer ilike '%' || left(coalesce(r->>'insurer', ''), 2) || '%') desc limit 1;
    if mid is null and coalesce(r->>'fc_name', '') <> '' then
      select id into mid from public.profiles where active and trim(r->>'fc_name') in (name, az_name)
        and (select count(*) from public.profiles x where x.active and trim(r->>'fc_name') in (x.name, x.az_name)) = 1;
    end if;
    if mid is null then unmatched := unmatched || jsonb_build_object('policy_no', right(pno, 4), 'fc_name', r->>'fc_name'); end if;
    select exists (select 1 from public.cmp_todo where policy_no = pno and state <> 'cleared') into was;
    insert into public.cmp_todo as t (policy_no, insurer, product, contract_date, contractor, insured, ez_status, docs, fc_name, member_id, policy_id, state)
    values (pno, r->>'insurer', left(r->>'product', 160), nullif(r->>'contract_date', '')::date, r->>'contractor', r->>'insured', r->>'ez_status',
            r->>'docs', r->>'fc_name', mid, pol_id, case when (r->>'sent')::boolean then 'sent' else 'open' end)
    on conflict (policy_no) do update set
      insurer = excluded.insurer, product = excluded.product, contract_date = excluded.contract_date,
      contractor = coalesce(nullif(excluded.contractor, ''), t.contractor), insured = coalesce(nullif(excluded.insured, ''), t.insured),
      ez_status = excluded.ez_status, docs = excluded.docs, fc_name = excluded.fc_name,
      member_id = coalesce(t.member_id, excluded.member_id), policy_id = coalesce(excluded.policy_id, t.policy_id), last_seen = now(), cleared_at = null,
      state = case when t.state = 'cleared' then excluded.state
                   when excluded.state = 'sent' and t.state = 'open' then 'sent'
                   else t.state end;
    if was then n_keep := n_keep + 1; else n_new := n_new + 1; end if;
  end loop;
  if p_full then
    update public.cmp_todo set state = 'cleared', cleared_at = now() where state <> 'cleared' and not (policy_no = any (nos));
    get diagnostics n_clear = row_count;
  end if;
  return jsonb_build_object('rows', coalesce(array_length(nos, 1), 0), 'new', n_new, 'kept', n_keep, 'cleared', n_clear, 'unmatched', unmatched);
end $$;
revoke execute on function public.cmp_todo_upload(jsonb, boolean) from public, anon;
grant execute on function public.cmp_todo_upload(jsonb, boolean) to authenticated;

-- 배정 안 된 건 직접 배정 (총무·운영자·지점장)
create or replace function public.cmp_todo_assign(p_id uuid, p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app.can_sync() or app.is_bm()) then raise exception '권한이 없어요'; end if;
  update public.cmp_todo set member_id = p_member where id = p_id;
end $$;
revoke execute on function public.cmp_todo_assign(uuid, uuid) from public, anon;
grant execute on function public.cmp_todo_assign(uuid, uuid) to authenticated;

-- ===================================================================== 전송 요청 (FC 폰 → PC)
create table if not exists public.cmp_requests (
  id           uuid primary key,                                                   -- 폰이 만든 id (잠글 때 AAD)
  todo_id      uuid not null references public.cmp_todo(id) on delete cascade,
  requester_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  sealed       text check (length(sealed) <= 20000),                               -- {phone, reason, insured} PC 공개키로 잠김
  pubkey       text not null check (length(pubkey) between 40 and 400),            -- 폰 공개키
  status       text not null default 'wait' check (status in ('wait', 'working', 'done', 'fail')),
  msg          text check (length(msg) <= 200),
  payload      text check (length(payload) <= 20000),                              -- {url} 폰 공개키로 잠김
  created_at   timestamptz not null default now(),
  picked_at    timestamptz,
  done_at      timestamptz
);
create index if not exists cmp_requests_wait on public.cmp_requests (created_at) where status in ('wait', 'working');
create index if not exists cmp_requests_todo on public.cmp_requests (todo_id);
comment on table public.cmp_requests is '비교확인서 전송 요청. 고객 번호는 잠긴 글자로만, 끝나면 지우고 2일 뒤 줄도 삭제';

alter table public.cmp_requests enable row level security;
drop policy if exists cmp_req_insert on public.cmp_requests;
drop policy if exists cmp_req_read on public.cmp_requests;
drop policy if exists cmp_req_delete on public.cmp_requests;
create policy cmp_req_insert on public.cmp_requests for insert to authenticated with check (requester_id = auth.uid());
create policy cmp_req_read on public.cmp_requests for select to authenticated using (requester_id = auth.uid());
create policy cmp_req_delete on public.cmp_requests for delete to authenticated using (requester_id = auth.uid() and status in ('done', 'fail'));

create or replace function app.cmp_req_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare t public.cmp_todo;
begin
  select * into t from public.cmp_todo where id = new.todo_id;
  if t.id is null then raise exception '목록에 없는 계약이에요'; end if;
  if t.member_id is null or not app.can_see(t.member_id) then raise exception '담당 계약만 보낼 수 있어요'; end if;
  if t.state = 'cleared' then raise exception '이미 작성된 계약이에요'; end if;
  if exists (select 1 from public.cmp_requests where todo_id = new.todo_id and status in ('wait', 'working')) then
    raise exception '이미 보내는 중이에요';
  end if;
  if (select count(*) from public.cmp_requests where requester_id = new.requester_id and status in ('wait', 'working')) >= 20 then
    raise exception '기다리는 요청이 20건이에요. 처리된 뒤 다시 요청해 주세요';
  end if;
  if new.sealed is null or new.sealed !~ '^\{"epk"' then raise exception '고객 번호는 잠긴 형태로만 보낼 수 있어요'; end if;
  new.status := 'wait'; new.payload := null; new.msg := null; new.picked_at := null; new.done_at := null; new.created_at := now();
  update public.cmp_todo set state = 'requested' where id = new.todo_id and state in ('open', 'sent');
  return new;
end $$;
drop trigger if exists cmp_req_guard on public.cmp_requests;
create trigger cmp_req_guard before insert on public.cmp_requests for each row execute function app.cmp_req_guard();

-- 폰: 내 앞에 기다리는 건수
create or replace function public.cmp_ahead(p_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.cmp_requests w, public.cmp_requests me
   where me.id = p_id and me.requester_id = auth.uid() and w.status in ('wait', 'working') and w.created_at < me.created_at;
$$;
grant execute on function public.cmp_ahead(uuid) to authenticated;

-- PC: 다음 요청 하나 (먼저 온 순서). 10분 넘게 '보내는 중'인 줄은 다시 대기로 — 단, 에즈에 이미 보냈을 수 있으니
--  PC는 다시 잡은 줄(retry = true)이면 보내기 전에 간편확인서 관리에서 그 증권번호를 먼저 확인함
create or replace function public.cmp_next() returns table (id uuid, sealed text, pubkey text, retry boolean, todo jsonb, requester_name text, requester_emp text, waiting int)
language plpgsql security definer set search_path = public as $$
declare r public.cmp_requests; again boolean := false;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  update public.cmp_requests set status = 'wait' where status = 'working' and picked_at < now() - interval '10 minutes';
  select * into r from public.cmp_requests where status = 'wait' order by created_at limit 1 for update skip locked;
  if r.id is null then return; end if;
  again := r.picked_at is not null;
  update public.cmp_requests set status = 'working', picked_at = now() where cmp_requests.id = r.id;
  return query select r.id, r.sealed, r.pubkey, again,
    (select jsonb_build_object('policy_no', t.policy_no, 'insurer', t.insurer, 'product', t.product, 'contract_date', t.contract_date,
            'contractor', t.contractor, 'insured', t.insured, 'fc_name', t.fc_name) from public.cmp_todo t where t.id = r.todo_id),
    coalesce(nullif(pr.az_name, ''), pr.name), pr.emp_no, (select count(*)::int from public.cmp_requests w where w.status = 'wait')
    from public.profiles pr where pr.id = r.requester_id;
end $$;
revoke execute on function public.cmp_next() from public, anon;
grant execute on function public.cmp_next() to authenticated;

-- PC: 결과. done = 잠긴 {url} (없어도 됨) / fail = 짧은 까닭(고객 정보 없이). 어느 쪽이든 잠긴 번호(sealed)는 바로 지움
create or replace function public.cmp_set(p_id uuid, p_status text, p_payload text default null, p_msg text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.cmp_requests;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  if p_status not in ('done', 'fail') then raise exception '상태 값이 잘못됐어요'; end if;
  if p_payload is not null and p_payload !~ '^\{"epk"' then raise exception '결과는 잠긴 형태로만 올릴 수 있어요'; end if;
  update public.cmp_requests set status = p_status, sealed = null, payload = case when p_status = 'done' then p_payload end,
    msg = left(p_msg, 200), done_at = now() where id = p_id returning * into r;
  if r.id is null then return; end if;
  if p_status = 'done' then
    update public.cmp_todo set state = 'sent', sent_at = now(), sent_by = r.requester_id where id = r.todo_id and state <> 'cleared';
  else
    update public.cmp_todo set state = 'open' where id = r.todo_id and state = 'requested';
  end if;
end $$;
revoke execute on function public.cmp_set(uuid, text, text, text) from public, anon;
grant execute on function public.cmp_set(uuid, text, text, text) to authenticated;

-- 2일 지난 요청 줄 삭제 · 14일 지난 '확인 끝' 목록 줄 삭제
select cron.schedule('pf_cmp_clean', '23 * * * *', $$delete from public.cmp_requests where created_at < now() - interval '2 days';
  delete from public.cmp_todo where state = 'cleared' and cleared_at < now() - interval '14 days'$$);

-- 이 프로젝트는 새 표에 기본 권한이 없어서 따로 줌 (040 때 확인)
grant select on public.cmp_todo to authenticated;
grant select, insert, delete on public.cmp_requests to authenticated;
