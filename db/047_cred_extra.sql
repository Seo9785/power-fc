-- 047: 보험사 전산 로그인에 '추가값' 칸 (서정원 2026-12-04)
--  FC 메모의 세 번째 값(2차 인증 번호, 추가 비번, 다른 시스템 두 번째 비번 등)을 같이 암호화해 보관.
--  enc 안 json 에 extra 키만 늘어남 (표 구조 그대로). 빈 값이면 예전 값 유지.
drop function if exists public.cred_set(uuid, text, text, text);
create or replace function public.cred_set(p_member uuid, p_insurer text, p_login text, p_pw text, p_extra text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare old jsonb := '{}'::jsonb; e bytea; v jsonb; rid uuid; ins text := left(trim(coalesce(p_insurer, '')), 30);
begin
  if p_member is null then p_member := auth.uid(); end if;
  if not ((p_member = auth.uid() and app.is_self_alive()) or app.is_secretary() or app.is_owner()) then raise exception '본인이나 비서만 넣을 수 있어요'; end if;
  if ins = '' then raise exception '보험사를 골라 주세요'; end if;
  select enc into e from public.insurer_logins where member_id = p_member and insurer = ins;
  if e is not null then old := extensions.pgp_sym_decrypt(e, (select k from app.pii_key))::jsonb; end if;
  v := jsonb_build_object('login', coalesce(nullif(left(trim(coalesce(p_login, '')), 60), ''), old->>'login', ''),
                          'pw', coalesce(nullif(left(coalesce(p_pw, ''), 60), ''), old->>'pw', ''),
                          'extra', coalesce(nullif(left(trim(coalesce(p_extra, '')), 200), ''), old->>'extra', ''));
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
revoke execute on function public.cred_set(uuid, text, text, text, text) from public, anon;
grant execute on function public.cred_set(uuid, text, text, text, text) to authenticated;
