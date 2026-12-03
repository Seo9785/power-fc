-- 041 · 메리츠 보장분석 불러오기 요청 (2026-12-03)
--  보장분석 도구에서 FC가 '메리츠에서 불러오기'를 누르면, 메리츠 공용 코드로 로그인된 PC(지금은 대표님 PC, 토요일부터 지점 PC)가
--  메리츠 보장분석을 읽어 그 폰으로만 열리게 잠가 보냄 → 앱이 기존 계약을 자동으로 채움
--  · 서버에 고객 정보를 읽을 수 있는 글자로 두지 않음
--    sealed  = 폰이 PC 공개키(pc_keys 'meritz')로 잠근 {이름·생년월일}. PC가 끝내면 바로 지움
--    payload = PC가 그 폰 공개키로 잠근 보장분석 결과. 폰이 받으면 줄째로 지움
--  · 남는 것: 요청자 · 시각 · 상태 · 짧은 까닭. 무엇이든 1일 지나면 자동 삭제
--  · PC는 동의서 요청과 같은 프로그램(consent_relay.py)이 한 건씩 차례로 처리. 한 사람이 기다리는 요청은 3건까지

create table if not exists public.bojang_requests (
  id           uuid primary key,                                                   -- 폰이 만든 id (잠글 때 AAD)
  requester_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  sealed       text check (length(sealed) <= 20000),
  pubkey       text not null check (length(pubkey) between 40 and 400),
  status       text not null default 'wait' check (status in ('wait', 'working', 'done', 'no_consent', 'fail')),
  msg          text check (length(msg) <= 200),
  payload      text check (length(payload) <= 3000000),
  created_at   timestamptz not null default now(),
  picked_at    timestamptz,
  done_at      timestamptz
);
create index if not exists bojang_requests_wait on public.bojang_requests (created_at) where status in ('wait', 'working');
comment on table public.bojang_requests is '메리츠 보장분석 불러오기 요청. 고객 정보는 잠긴 글자로만, 끝나면 지우고 1일 뒤 줄도 삭제';

alter table public.bojang_requests enable row level security;
drop policy if exists bojang_req_insert on public.bojang_requests;
drop policy if exists bojang_req_read on public.bojang_requests;
drop policy if exists bojang_req_delete on public.bojang_requests;
create policy bojang_req_insert on public.bojang_requests for insert to authenticated with check (requester_id = auth.uid());
create policy bojang_req_read on public.bojang_requests for select to authenticated using (requester_id = auth.uid());
create policy bojang_req_delete on public.bojang_requests for delete to authenticated using (requester_id = auth.uid());

create or replace function app.bojang_req_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.bojang_requests where requester_id = new.requester_id and status in ('wait', 'working')) >= 3 then
    raise exception '앞에 보낸 불러오기가 끝난 뒤 다시 눌러 주세요';
  end if;
  if new.sealed is null or new.sealed !~ '^\{"epk"' then raise exception '고객 정보는 잠긴 형태로만 보낼 수 있어요'; end if;
  new.status := 'wait'; new.payload := null; new.msg := null; new.picked_at := null; new.done_at := null; new.created_at := now();
  return new;
end $$;
drop trigger if exists bojang_req_guard on public.bojang_requests;
create trigger bojang_req_guard before insert on public.bojang_requests for each row execute function app.bojang_req_guard();

create or replace function public.bojang_ahead(p_id uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.bojang_requests w, public.bojang_requests me
   where me.id = p_id and me.requester_id = auth.uid() and w.status in ('wait', 'working') and w.created_at < me.created_at;
$$;
grant execute on function public.bojang_ahead(uuid) to authenticated;

-- PC: 다음 요청 하나 (먼저 온 순서). 5분 넘게 '읽는 중'이면 PC가 멈췄던 것으로 보고 다시 대기로
create or replace function public.bojang_next() returns table (id uuid, sealed text, pubkey text, requester_name text, requester_meritz_no text, waiting int)
language plpgsql security definer set search_path = public as $$
declare r public.bojang_requests;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  update public.bojang_requests set status = 'wait' where status = 'working' and picked_at < now() - interval '5 minutes';
  select * into r from public.bojang_requests where status = 'wait' order by created_at limit 1 for update skip locked;
  if r.id is null then return; end if;
  update public.bojang_requests set status = 'working', picked_at = now() where bojang_requests.id = r.id;
  return query select r.id, r.sealed, r.pubkey, pr.name, pr.meritz_no,
    (select count(*)::int from public.bojang_requests w where w.status = 'wait')
    from public.profiles pr where pr.id = r.requester_id;
end $$;
grant execute on function public.bojang_next() to authenticated;

-- PC: 결과. done = 잠긴 결과 / no_consent = 동의 없음·만료 / fail = 짧은 까닭(고객 정보 없이)
create or replace function public.bojang_set(p_id uuid, p_status text, p_payload text default null, p_msg text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  if p_status not in ('done', 'no_consent', 'fail') then raise exception '상태 값이 잘못됐어요'; end if;
  if p_status = 'done' and (p_payload is null or p_payload !~ '^\{"epk"') then raise exception '결과는 잠긴 형태로만 올릴 수 있어요'; end if;
  update public.bojang_requests set status = p_status, sealed = null, payload = case when p_status = 'done' then p_payload end,
    msg = left(p_msg, 200), done_at = now() where id = p_id;
end $$;
grant execute on function public.bojang_set(uuid, text, text, text) to authenticated;

select cron.schedule('pf_bojang_req_clean', '23 * * * *', $$delete from public.bojang_requests where created_at < now() - interval '1 day'$$);

-- 이 프로젝트는 새 표에 기본 권한이 없어서 따로 줌 (2026-12-03 실서버에 적용)
grant select, insert, delete on public.bojang_requests to authenticated;
