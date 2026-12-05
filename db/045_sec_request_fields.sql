-- 045: 비서에게 요청(고등) 고객 정보 칸 추가 — 직장명(company)·운전여부(drive)  (서정원 2026-12-04)
--  고객에게 받는 7줄 양식(성함·주민번호·연락처·주소·직장명·하는일·운전여부)을 FC가 붙여넣으면 앱이 칸별로 나눠 저장.
--  저장 방식은 043 그대로: 암호화(app.pii_key), 비서·운영자만 열람(기록), 완료·취소 7일 뒤 자동 삭제.
create or replace function public.sec_request_pii_set(p_id uuid, p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare clean jsonb;
begin
  if not exists (select 1 from public.sec_requests where id = p_id and member_id = auth.uid() and status = 'new') then raise exception '내가 접수한 요청에만 붙일 수 있어요'; end if;
  select coalesce(jsonb_object_agg(k, left(trim(v), 300)), '{}'::jsonb) into clean
    from jsonb_each_text(coalesce(p, '{}'::jsonb)) as e(k, v)
   where k in ('rrn', 'phone', 'address', 'company', 'job', 'drive', 'email', 'etc') and trim(coalesce(v, '')) <> '';
  if clean = '{}'::jsonb then return; end if;
  insert into public.sec_request_pii (request_id, enc) values (p_id, extensions.pgp_sym_encrypt(clean::text, (select k from app.pii_key)))
  on conflict (request_id) do update set enc = excluded.enc, created_at = now();
end $$;
revoke execute on function public.sec_request_pii_set(uuid, jsonb) from public, anon;
grant execute on function public.sec_request_pii_set(uuid, jsonb) to authenticated;
