-- 046: 비서 요청 기록 (서정원 2026-12-04 "비서업무 요청한거 기록 남게")
--  · 누가·언제 요청했고, 언제 진행 중·보완·완료·취소가 됐는지, 인증번호 요청·전달 시각까지 한 줄씩 남김
--  · 고객 개인정보는 넣지 않음 (요청서의 고객 이름·보험사·종류만). 고객 정보 자체는 043대로 완료·취소 7일 뒤 삭제
--  · 볼 수 있는 사람: 요청한 FC 본인, 비서, 운영자. 앱에서 고치거나 지울 수 없음 (트리거만 씀)
create table if not exists public.sec_request_log (
  id          bigint generated always as identity primary key,
  request_id  uuid not null references public.sec_requests(id) on delete cascade,
  member_id   uuid,                         -- 요청한 FC (보기 권한용)
  event       text not null,                -- new / doing / hold / done / cancel / otp_ask / otp_sent
  actor_id    uuid,
  actor_name  text,
  note        text,                         -- 비서 한마디 앞부분 (최대 100자)
  at          timestamptz not null default now()
);
create index if not exists sec_request_log_r on public.sec_request_log (request_id, at);
alter table public.sec_request_log enable row level security;
revoke all on public.sec_request_log from anon, authenticated;
grant select on public.sec_request_log to authenticated;
drop policy if exists srl_read on public.sec_request_log;
create policy srl_read on public.sec_request_log for select to authenticated
  using (member_id = auth.uid() or app.is_secretary() or app.is_owner());

create or replace function app.tg_sec_request_log() returns trigger language plpgsql security definer set search_path = public as $$
declare nm text := (select name from public.profiles where id = auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name) values (new.id, new.member_id, 'new', auth.uid(), nm);
  else
    if new.status is distinct from old.status then
      insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name, note)
      values (new.id, new.member_id, new.status, auth.uid(), nm, case when new.reply is distinct from old.reply then left(new.reply, 100) end);
    elsif new.reply is distinct from old.reply and new.reply is not null then
      insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name, note) values (new.id, new.member_id, 'reply', auth.uid(), nm, left(new.reply, 100));
    end if;
    if new.otp_asked_at is distinct from old.otp_asked_at and new.otp_asked_at is not null then
      insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name) values (new.id, new.member_id, 'otp_ask', auth.uid(), nm);
    end if;
  end if;
  return null;
end $$;
drop trigger if exists sec_request_log on public.sec_requests;
create trigger sec_request_log after insert or update on public.sec_requests for each row execute function app.tg_sec_request_log();

-- 인증번호 전달 (번호는 안 남김)
create or replace function app.tg_otp_log() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.request_id is not null then
    insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name)
    values (new.request_id, new.member_id, 'otp_sent', new.member_id, (select name from public.profiles where id = new.member_id));
  end if;
  return null;
end $$;
drop trigger if exists cred_otp_log on public.cred_otps;
create trigger cred_otp_log after insert on public.cred_otps for each row execute function app.tg_otp_log();

-- 이미 있는 요청은 접수 기록 한 줄씩 채움
insert into public.sec_request_log (request_id, member_id, event, actor_id, actor_name, at)
select r.id, r.member_id, 'new', r.member_id, p.name, r.created_at from public.sec_requests r left join public.profiles p on p.id = r.member_id
 where not exists (select 1 from public.sec_request_log l where l.request_id = r.id);
