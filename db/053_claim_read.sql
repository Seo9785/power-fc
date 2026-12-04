-- 053 · 병원서류 AI 읽기 (예상 보험금) 하루 한도 (2026-12-05)
--  · 앱 '예상 보험금'에서 FC가 올린 병원서류 사진을 daily-notify(claim_read)가 AI로 한 번 읽고 결과만 돌려줌
--  · 서류·읽은 내용은 서버 어디에도 저장하지 않음. 남기는 건 누가 언제 몇 장 읽었는지(audit_log)와 하루 횟수뿐
--  · AI 문구 추천(ai_quota_hit, 'ai:' 통)과 따로 세도록 통 이름을 받는 함수
create or replace function public.ai_quota_bucket(p_member uuid, p_bucket text, p_max int) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int; b text := p_bucket || ':' || p_member::text;
begin
  perform pg_advisory_xact_lock(hashtext(b));
  select count(*) into n from app.rate_hits where bucket = b and at > now() - interval '1 day';
  if n >= p_max then return false; end if;
  insert into app.rate_hits (bucket) values (b);
  return true;
end $$;
revoke execute on function public.ai_quota_bucket(uuid, text, int) from public, anon, authenticated;
grant execute on function public.ai_quota_bucket(uuid, text, int) to service_role;
