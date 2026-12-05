-- 054: 비서에게 요청할 때 첨부파일 (서정원 2026-12-04 "FC가 비서에게 업무 요청할 때 첨부파일도, 비서는 저장·출력 버튼")
--  · 파일은 폰·PC에서 먼저 잠근 뒤(AES-256-GCM, 파일마다 새 키) 비공개 저장소 'sec-files'에 올림 → 저장소에는 잠긴 덩어리만 있음
--  · 파일 키는 서버에서 한 번 더 암호화(043의 pii_key)해 따로 보관, 앱에서 직접 못 읽음.
--    파일을 열려면 sec_file_open 함수로 키를 받아야 하고, 그때마다 열람 기록(audit_log + 요청 기록)이 남음
--  · 볼 수 있는 사람: 요청한 FC 본인, 비서, 운영자 (043 요청서와 같음)
--  · 올릴 수 있는 사람: 요청한 FC(접수·진행 중·보완 상태), 비서·운영자(처리 결과 파일)
--  · 지우기: 요청이 완료·취소되고 7일 뒤 자동(고객 정보와 같은 날). 키를 먼저 지우므로 저장소 파일이 남아도 못 엶.
--    저장소 파일 자체는 지울 목록(app.sec_file_trash)에 올려 두고 daily-notify(kind 'sec_file_purge')가 매일 지움
--  · 한 요청에 10개까지, 한 파일 20MB까지 (앱에서도 막음)

create table if not exists public.sec_request_files (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references public.sec_requests(id) on delete cascade,
  member_id    uuid not null,                    -- 요청한 FC (보기 권한용, 요청서에서 복사)
  uploader_id  uuid,
  uploader_name text,
  from_sec     boolean not null default false,   -- 비서·운영자가 올린 결과 파일
  name         text not null check (length(name) between 1 and 120),
  mime         text check (length(mime) <= 100),
  size         bigint not null check (size between 1 and 20971520),
  path         text not null unique,             -- 저장소 경로 '<요청 id>/<파일 id>'
  created_at   timestamptz not null default now()
);
create index if not exists sec_request_files_r on public.sec_request_files (request_id, created_at);
alter table public.sec_request_files enable row level security;
revoke all on public.sec_request_files from anon, authenticated;
grant select on public.sec_request_files to authenticated;   -- 쓰기는 함수로만
drop policy if exists srf_read on public.sec_request_files;
create policy srf_read on public.sec_request_files for select to authenticated
  using (member_id = auth.uid() or app.is_secretary() or app.is_owner());

-- 퇴사·반려 계정의 남은 토큰 막기 (049와 같은 RESTRICTIVE 정책)
drop policy if exists pf_not_left on public.sec_request_files;
create policy pf_not_left on public.sec_request_files as restrictive for all to authenticated using (app.not_left()) with check (app.not_left());

create table if not exists app.sec_file_keys (
  file_id uuid primary key references public.sec_request_files(id) on delete cascade,
  enc     bytea not null
);
revoke all on app.sec_file_keys from public, anon, authenticated;

-- 저장소에서 지울 파일 목록 (지운 뒤 서버 함수가 비움)
create table if not exists app.sec_file_trash (
  path   text primary key,
  at     timestamptz not null default now()
);
revoke all on app.sec_file_trash from public, anon, authenticated;

create or replace function app.tg_sec_file_trash() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into app.sec_file_trash (path) values (old.path) on conflict do nothing;
  return old;
end $$;
drop trigger if exists sec_file_trash on public.sec_request_files;
create trigger sec_file_trash after delete on public.sec_request_files for each row execute function app.tg_sec_file_trash();

-- 저장소: 경로 첫 폴더 = 요청 id. 올리기는 요청한 FC(열린 요청)·비서·운영자, 보기는 요청서를 볼 수 있는 사람
create or replace function app.sec_file_req(p_name text) returns uuid language plpgsql immutable as $$
begin return split_part(p_name, '/', 1)::uuid; exception when others then return null; end $$;
create or replace function app.sec_file_can(p_name text, p_write boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.sec_requests r where r.id = app.sec_file_req(p_name)
     and (app.is_secretary() or app.is_owner()
          or (r.member_id = auth.uid() and (not p_write or r.status in ('new', 'doing', 'hold')))))
$$;
revoke execute on function app.sec_file_can(text, boolean) from public, anon;
grant execute on function app.sec_file_can(text, boolean), app.sec_file_req(text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit) values ('sec-files', 'sec-files', false, 20971600)
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;
drop policy if exists secfiles_read on storage.objects;
create policy secfiles_read on storage.objects for select to authenticated
  using (bucket_id = 'sec-files' and app.sec_file_can(name, false));
drop policy if exists secfiles_write on storage.objects;
create policy secfiles_write on storage.objects for insert to authenticated
  with check (bucket_id = 'sec-files' and app.sec_file_can(name, true));
drop policy if exists secfiles_delete on storage.objects;
create policy secfiles_delete on storage.objects for delete to authenticated
  using (bucket_id = 'sec-files' and (app.is_secretary() or app.is_owner()
    or (owner_id = auth.uid()::text and app.sec_file_can(name, true))));

-- 파일 붙이기 (저장소에 잠긴 파일을 올린 뒤 부름). p_key = 파일 키(base64)
create or replace function public.sec_file_add(p_request uuid, p_path text, p_name text, p_mime text, p_size bigint, p_key text) returns uuid
language plpgsql security definer set search_path = public as $$
declare r public.sec_requests; staff boolean := app.is_secretary() or app.is_owner(); nm text := (select name from public.profiles where id = auth.uid()); fid uuid;
begin
  if not app.not_left() then raise exception '사용할 수 없는 계정이에요'; end if;
  select * into r from public.sec_requests where id = p_request;
  if r.id is null then raise exception '요청을 찾지 못했어요'; end if;
  if not staff and (r.member_id is distinct from auth.uid() or r.status not in ('new', 'doing', 'hold')) then raise exception '내가 보낸 진행 중 요청에만 붙일 수 있어요'; end if;
  if split_part(coalesce(p_path, ''), '/', 1) <> p_request::text then raise exception '파일 경로가 맞지 않아요'; end if;
  if (select count(*) from public.sec_request_files where request_id = p_request) >= 10 then raise exception '한 요청에 10개까지 붙일 수 있어요'; end if;
  if coalesce(length(p_key), 0) not between 40 and 60 then raise exception '파일 키가 이상해요'; end if;
  insert into public.sec_request_files (request_id, member_id, uploader_id, uploader_name, from_sec, name, mime, size, path)
  values (p_request, r.member_id, auth.uid(), nm, staff and r.member_id is distinct from auth.uid(), left(trim(p_name), 120), left(p_mime, 100), p_size, p_path) returning id into fid;
  insert into app.sec_file_keys (file_id, enc) values (fid, extensions.pgp_sym_encrypt(p_key, (select k from app.pii_key)));
  insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name, note) values (p_request, r.member_id, 'file_add', auth.uid(), nm, left(trim(p_name), 100));
  return fid;
end $$;

-- 파일 열기 (저장·출력·미리보기). 키와 경로를 돌려주고 기록을 남김
create or replace function public.sec_file_open(p_id uuid, p_why text default 'open') returns jsonb
language plpgsql security definer set search_path = public as $$
declare f public.sec_request_files; e bytea; nm text := (select name from public.profiles where id = auth.uid()); why text := case when p_why in ('save', 'print', 'view') then p_why else 'open' end;
begin
  if not app.not_left() then raise exception '사용할 수 없는 계정이에요'; end if;
  select * into f from public.sec_request_files where id = p_id;
  if f.id is null then raise exception '파일이 없어요 (지워졌을 수 있어요)'; end if;
  if not (f.member_id = auth.uid() or app.is_secretary() or app.is_owner()) then raise exception '요청한 FC와 비서만 열 수 있어요'; end if;
  select enc into e from app.sec_file_keys where file_id = p_id;
  if e is null then raise exception '파일 키가 없어요 (보관 기간이 지났어요)'; end if;
  insert into public.audit_log (actor_id, actor_name, tbl, row_id, action) values (auth.uid(), nm, 'sec_request_files', p_id, 'read:' || why);
  if auth.uid() is distinct from f.uploader_id then
    insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name, note) values (f.request_id, f.member_id, 'file_' || why, auth.uid(), nm, left(f.name, 100));
  end if;
  return jsonb_build_object('path', f.path, 'key', extensions.pgp_sym_decrypt(e, (select k from app.pii_key)), 'name', f.name, 'mime', f.mime);
end $$;

-- 파일 빼기: 올린 사람(요청이 아직 열려 있을 때) 또는 비서·운영자
create or replace function public.sec_file_del(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare f public.sec_request_files; st text;
begin
  select * into f from public.sec_request_files where id = p_id;
  if f.id is null then return null; end if;
  select status into st from public.sec_requests where id = f.request_id;
  if not (app.is_secretary() or app.is_owner() or (f.uploader_id = auth.uid() and st in ('new', 'doing', 'hold'))) then raise exception '올린 사람만, 요청이 끝나기 전에 뺄 수 있어요'; end if;
  delete from public.sec_request_files where id = p_id;
  insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name, note) values (f.request_id, f.member_id, 'file_del', auth.uid(), (select name from public.profiles where id = auth.uid()), left(f.name, 100));
  return f.path;
end $$;
revoke execute on function public.sec_file_add(uuid, text, text, text, bigint, text), public.sec_file_open(uuid, text), public.sec_file_del(uuid) from public, anon;
grant execute on function public.sec_file_add(uuid, text, text, text, bigint, text), public.sec_file_open(uuid, text), public.sec_file_del(uuid) to authenticated;

-- 서버 함수(service_role)용: 지울 저장소 경로 받기 / 지운 것 표시
create or replace function public.sec_file_trash_list() returns setof text
language sql stable security definer set search_path = public as $$ select path from app.sec_file_trash order by at limit 500 $$;
create or replace function public.sec_file_trash_done(p_paths text[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int; begin delete from app.sec_file_trash where path = any(p_paths); get diagnostics n = row_count; return n; end $$;
revoke execute on function public.sec_file_trash_list(), public.sec_file_trash_done(text[]) from public, anon, authenticated;
grant execute on function public.sec_file_trash_list(), public.sec_file_trash_done(text[]) to service_role;

-- 자동 삭제: 완료·취소 7일 뒤 (고객 정보 043과 같은 기준). 키가 같이 지워지고 저장소 파일은 지울 목록으로
create or replace function app.purge_sec_files() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from public.sec_request_files f using public.sec_requests r
   where r.id = f.request_id and r.status in ('done', 'cancel') and r.updated_at < now() - interval '7 days';
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function app.purge_sec_files() from public, anon, authenticated;
select cron.unschedule(jobname) from cron.job where jobname in ('pf_purge_sec_files', 'pf_sec_file_trash');
select cron.schedule('pf_purge_sec_files', '45 18 * * *', $$select app.purge_sec_files()$$);              -- 03:45 KST
select cron.schedule('pf_sec_file_trash', '50 18 * * *', $$select app.call_daily_notify('sec_file_purge')$$);   -- 03:50 KST 저장소 비우기
