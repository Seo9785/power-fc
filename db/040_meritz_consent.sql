-- 040 · 메리츠 가입설계동의서 요청 (2026-12-03)
--  FC가 앱에서 요청 → 고객이 FC 폰에서 10개 체크·서명 → 메리츠 전산이 켜진 PC(지금은 대표님 PC, 새 PC 오면 그 PC)가
--  동의서를 만들어 서명을 넣음 → FC 폰에 PDF가 떠서 모바일 팩스로 보냄 (새 PC 전까지)
--  · 서버에 고객 정보를 읽을 수 있는 글자로 두지 않음
--    sealed  = 폰이 PC 공개키로 잠근 {이름·주민번호·체크·서명}. PC가 끝내면(성공·실패) 바로 지움
--    payload = PC가 그 폰 공개키로 잠근 동의서 PDF. 폰이 받으면 줄째로 지움
--  · 남는 것: 요청자 · 시각 · 상태 · 짧은 실패 까닭. 무엇이든 2일 지나면 자동 삭제
--  · PC는 한 번에 한 건씩, 먼저 온 순서. 한 사람이 기다리는 요청은 5건까지

-- PC 공개키 (개인키는 PC 안에만)
create table if not exists public.pc_keys (
  name       text primary key,
  pubkey     text not null check (length(pubkey) between 40 and 400),
  updated_at timestamptz not null default now()
);
alter table public.pc_keys enable row level security;
drop policy if exists pc_keys_read on public.pc_keys;
create policy pc_keys_read on public.pc_keys for select to authenticated using (true);

create or replace function public.pc_key_set(p_name text, p_pubkey text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  insert into public.pc_keys (name, pubkey, updated_at) values (p_name, p_pubkey, now())
  on conflict (name) do update set pubkey = excluded.pubkey, updated_at = now();
end $$;
grant execute on function public.pc_key_set(text, text) to authenticated;

create table if not exists public.consent_requests (
  id           uuid primary key,                                                   -- 폰이 만든 id (잠글 때 AAD로 씀)
  requester_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  sealed       text check (length(sealed) <= 600000),
  pubkey       text not null check (length(pubkey) between 40 and 400),            -- 폰 공개키
  status       text not null default 'wait' check (status in ('wait', 'working', 'done', 'fail')),
  msg          text check (length(msg) <= 200),
  payload      text check (length(payload) <= 8000000),
  created_at   timestamptz not null default now(),
  picked_at    timestamptz,
  done_at      timestamptz
);
create index if not exists consent_requests_wait on public.consent_requests (created_at) where status in ('wait', 'working');
create index if not exists consent_requests_req on public.consent_requests (requester_id);
comment on table public.consent_requests is '메리츠 가입설계동의서 요청. 고객 정보는 잠긴 글자로만, 끝나면 지우고 2일 뒤 줄도 삭제';

alter table public.consent_requests enable row level security;
drop policy if exists consent_req_insert on public.consent_requests;
drop policy if exists consent_req_read on public.consent_requests;
drop policy if exists consent_req_delete on public.consent_requests;
create policy consent_req_insert on public.consent_requests for insert to authenticated with check (requester_id = auth.uid());
create policy consent_req_read on public.consent_requests for select to authenticated using (requester_id = auth.uid());
create policy consent_req_delete on public.consent_requests for delete to authenticated using (requester_id = auth.uid());

create or replace function app.consent_req_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.consent_requests where requester_id = new.requester_id and status in ('wait', 'working')) >= 5 then
    raise exception '기다리는 동의서가 5건이에요. 만들어진 뒤 다시 요청해 주세요';
  end if;
  if new.sealed is null or new.sealed !~ '^\{"epk"' then raise exception '고객 정보는 잠긴 형태로만 보낼 수 있어요'; end if;
  new.status := 'wait'; new.payload := null; new.msg := null; new.picked_at := null; new.done_at := null; new.created_at := now();
  return new;
end $$;
drop trigger if exists consent_req_guard on public.consent_requests;
create trigger consent_req_guard before insert on public.consent_requests for each row execute function app.consent_req_guard();

-- 폰: 내 앞에 기다리는 건수
create or replace function public.consent_ahead(p_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.consent_requests w, public.consent_requests me
   where me.id = p_id and me.requester_id = auth.uid() and w.status in ('wait', 'working') and w.created_at < me.created_at;
$$;
grant execute on function public.consent_ahead(uuid) to authenticated;

-- PC: 다음 요청 하나 (먼저 온 순서). 10분 넘게 '만드는 중'인 줄은 PC가 멈췄던 것으로 보고 다시 대기로
create or replace function public.consent_next() returns table (id uuid, sealed text, pubkey text, requester_name text, requester_meritz_no text, waiting int)
language plpgsql security definer set search_path = public as $$
declare r public.consent_requests;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  update public.consent_requests set status = 'wait' where status = 'working' and picked_at < now() - interval '10 minutes';
  select * into r from public.consent_requests where status = 'wait' order by created_at limit 1 for update skip locked;
  if r.id is null then return; end if;
  update public.consent_requests set status = 'working', picked_at = now() where consent_requests.id = r.id;
  return query select r.id, r.sealed, r.pubkey, pr.name, pr.meritz_no,
    (select count(*)::int from public.consent_requests w where w.status = 'wait')
    from public.profiles pr where pr.id = r.requester_id;
end $$;
grant execute on function public.consent_next() to authenticated;

-- PC: 결과. done = 잠긴 PDF / fail = 짧은 까닭(고객 정보 없이). 어느 쪽이든 잠긴 고객 정보(sealed)는 바로 지움
create or replace function public.consent_set(p_id uuid, p_status text, p_payload text default null, p_msg text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  if p_status not in ('done', 'fail') then raise exception '상태 값이 잘못됐어요'; end if;
  if p_status = 'done' and (p_payload is null or p_payload !~ '^\{"epk"') then raise exception '결과는 잠긴 형태로만 올릴 수 있어요'; end if;
  update public.consent_requests set status = p_status, sealed = null, payload = case when p_status = 'done' then p_payload end,
    msg = left(p_msg, 200), done_at = now() where id = p_id;
end $$;
grant execute on function public.consent_set(uuid, text, text, text) to authenticated;

-- 2일 지난 줄은 무엇이든 삭제
select cron.schedule('pf_consent_req_clean', '17 * * * *', $$delete from public.consent_requests where created_at < now() - interval '2 days'$$);

-- 이 프로젝트는 새 표에 기본 권한이 없어서 따로 줌 (2026-12-03 실서버에 적용)
grant select on public.pc_keys to authenticated;
grant select, insert, delete on public.consent_requests to authenticated;
