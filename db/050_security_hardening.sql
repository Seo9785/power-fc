-- 050: 보안 강화 (2026-12-04 보안 점검)
--  사용자가 AI로 앱 구조를 뜯어봐도 장난치기 어렵게. 앱 코드는 공개돼 있으니 막는 곳은 전부 서버(DB)
--  1) 가입 승인 직전에 신청 직급을 '비서'로 바꿔 끼우는 길 막기 (승인 전이라도 본인은 신청 직급을 못 바꿈)
--  2) 가입할 때 사원번호는 로그인 아이디와 같아야 함 (남의 사번을 넣어 그 사람 계약을 끌어오는 것 막기)
--  3) 승인 뒤 이름을 다른 사람 이름으로 바꾸기 막기, 메리츠 사번은 다른 사람 것과 겹치면 막기, 바뀌면 운영자에게 알림
--  4) 민감정보(보험사 비밀번호·주민번호·인증번호) 열람 속도 제한: 10분 30번 · 하루 150번 넘으면 막고, 많이 열면 운영자 폰으로 알림
--  5) 권한 변경(운영자·동기화·비서·지점장·SM 지정)이 생기면 운영자 폰으로 알림 (계정을 뺏겼을 때 바로 알아채도록)
--  6) 요청 빈도 제한: 의견 · 비서 요청 · 인증번호 · 동의서/보장분석 요청 · 가입 신청 · AI 문구 추천
--  알림은 daily-notify 의 event 'security' 로 보냄 (함수 재배포 필요)

-- ---------------------------------------------------------------- 0) 보안 알림 표 + 보내기
create table if not exists public.security_alerts (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null,              -- bulk_read / role_change / name_change / meritz_change
  actor_id    uuid,
  actor_name  text,
  target_id   uuid,
  detail      text check (length(detail) <= 300),
  created_at  timestamptz not null default now()
);
create index if not exists security_alerts_at on public.security_alerts (created_at desc);
alter table public.security_alerts enable row level security;
revoke all on public.security_alerts from anon, authenticated;
grant select on public.security_alerts to authenticated;
grant select on public.security_alerts to service_role;
drop policy if exists sa_read on public.security_alerts;
create policy sa_read on public.security_alerts for select to authenticated using (app.is_owner());

-- 알림 남기기 + 운영자 폰으로 (알림이 실패해도 원래 작업은 그대로 진행)
create or replace function app.sec_alert(p_kind text, p_target uuid, p_detail text) returns void
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  insert into public.security_alerts (kind, actor_id, actor_name, target_id, detail)
  values (p_kind, auth.uid(), (select name from public.profiles where id = auth.uid()), p_target, left(p_detail, 300))
  returning id into aid;
  begin
    perform net.http_post(
      url := 'https://kiyirpyqcophryhzdsfy.supabase.co/functions/v1/daily-notify',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select v from public.push_config where k = 'cron_secret')),
      body := jsonb_build_object('kind', 'event', 'event', 'security', 'id', aid),
      timeout_milliseconds := 30000);
  exception when others then null;
  end;
end $$;
revoke execute on function app.sec_alert(text, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 공통: 빈도 제한
create table if not exists app.rate_hits (
  bucket text not null,
  at     timestamptz not null default now()
);
create index if not exists rate_hits_b on app.rate_hits (bucket, at desc);
revoke all on app.rate_hits from public, anon, authenticated;

-- p_bucket 안에서 p_win 동안 p_max 번까지만. 넘으면 오류 (서버 작업·SQL 편집기는 auth.uid() 가 없어 통과)
create or replace function app.rate_hit(p_bucket text, p_max int, p_win interval, p_msg text default null) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() is null then return; end if;
  perform pg_advisory_xact_lock(hashtext('rate:' || p_bucket));
  select count(*) into n from app.rate_hits where bucket = p_bucket and at > now() - p_win;
  if n >= p_max then
    raise exception '%', coalesce(p_msg, '잠시 뒤에 다시 해 주세요 (짧은 시간에 너무 많이 보냈어요)');
  end if;
  insert into app.rate_hits (bucket) values (p_bucket);
end $$;
revoke execute on function app.rate_hit(text, int, interval, text) from public, anon, authenticated;

create or replace function app.purge_rate_hits() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin delete from app.rate_hits where at < now() - interval '2 days'; get diagnostics n = row_count; return n; end $$;
revoke execute on function app.purge_rate_hits() from public, anon, authenticated;
select cron.unschedule(jobname) from cron.job where jobname = 'pf_purge_rate_hits';
select cron.schedule('pf_purge_rate_hits', '50 18 * * *', $$select app.purge_rate_hits()$$);

-- ---------------------------------------------------------------- 1) 신청 직급은 가입할 때만 (승인 전 바꿔 끼우기 막기)
--  예전(011): 승인 전 본인은 신청 직급을 바꿀 수 있었음 → 운영자가 'FC 신청'으로 보고 승인 누르는 순간
--  '비서'로 바꿔 두면 비서(전체 보험사 비밀번호 열람)로 승인되는 틈이 있었음. 이제는 운영자만 바꿈
create or replace function app.guard_profile_approve() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or app.is_owner() then return new; end if;
  if new.active and not old.active and coalesce(old.requested_grade, 'FC') <> 'FC' then
    raise exception 'SM·지점장·총무·비서 가입은 운영자(서정원)만 승인할 수 있어요';
  end if;
  if new.requested_grade is distinct from old.requested_grade then
    raise exception '신청 직급은 바꿀 수 없어요. 잘못 골랐으면 운영자에게 말해 주세요';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- 2) 가입: 사원번호 = 로그인 아이디, 가입 신청 빈도
create or replace function app.tg_profile_insert_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare e text;
begin
  if auth.uid() is null or app.is_owner() then return new; end if;
  perform app.rate_hit('signup', 150, interval '1 hour', '가입 신청이 몰려 잠시 막혔어요. 조금 뒤에 다시 해 주세요');
  begin
    select lower(split_part(email, '@', 1)) into e from auth.users where id = auth.uid() and lower(email) like '%@powerfc.app';
  exception when others then e := null;
  end;
  if e ~ '^[0-9a-z]+$' and lower(regexp_replace(coalesce(new.emp_no, ''), '[^0-9A-Za-z]', '', 'g')) <> e then
    new.emp_no := e;   -- 로그인 아이디(사번)로 맞춤
  end if;
  if nullif(trim(coalesce(new.meritz_no, '')), '') is not null
     and exists (select 1 from public.profiles p where p.meritz_no = trim(new.meritz_no) and p.left_at is null) then
    raise exception '이미 다른 사람이 쓰는 메리츠 사번이에요. 확인해 주세요';
  end if;
  return new;
end $$;
drop trigger if exists zz_profile_insert_check on public.profiles;
create trigger zz_profile_insert_check before insert on public.profiles for each row execute function app.tg_profile_insert_check();

-- ---------------------------------------------------------------- 3) 승인 뒤 이름·메리츠 사번 바꾸기
create or replace function app.tg_profile_identity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if new.name is distinct from old.name and (old.approved_at is not null or old.active) then
    if not app.is_owner() and exists (select 1 from public.profiles p where p.id <> old.id and p.left_at is null
                and replace(p.name, ' ', '') = replace(coalesce(new.name, ''), ' ', '')) then
      raise exception '다른 사람과 같은 이름으로는 바꿀 수 없어요. 동명이인이면 운영자에게 말해 주세요';
    end if;
    if old.id = auth.uid() and not app.is_owner() then
      perform app.sec_alert('name_change', old.id, format('이름 변경: %s → %s', old.name, new.name));
    end if;
  end if;
  if new.meritz_no is distinct from old.meritz_no and nullif(trim(coalesce(new.meritz_no, '')), '') is not null then
    if exists (select 1 from public.profiles p where p.id <> old.id and p.left_at is null and p.meritz_no = trim(new.meritz_no)) then
      raise exception '이미 다른 사람이 쓰는 메리츠 사번이에요. 확인해 주세요';
    end if;
  end if;
  if new.meritz_no is distinct from old.meritz_no and nullif(trim(coalesce(old.meritz_no, '')), '') is not null
     and (old.approved_at is not null or old.active) and not app.is_owner() then
    perform app.sec_alert('meritz_change', old.id, format('%s 님 메리츠 사번 변경: %s → %s', old.name, old.meritz_no, coalesce(new.meritz_no, '(지움)')));
  end if;
  return new;
end $$;
drop trigger if exists zz_profile_identity on public.profiles;
create trigger zz_profile_identity before update on public.profiles for each row execute function app.tg_profile_identity();

-- ---------------------------------------------------------------- 5) 권한 변경 알림 (운영자가 했어도 알림: 운영자 계정이 뺏긴 경우를 알아채려고)
create or replace function app.tg_role_alert() returns trigger
language plpgsql security definer set search_path = public as $$
declare d text := '';
begin
  if auth.uid() is null then return null; end if;
  if new.is_owner is distinct from old.is_owner then d := d || format(' 운영자 %s', case when new.is_owner then '지정' else '해제' end); end if;
  if new.can_sync is distinct from old.can_sync then d := d || format(' 동기화(총무) %s', case when new.can_sync then '지정' else '해제' end); end if;
  if new.is_secretary is distinct from old.is_secretary then d := d || format(' 비서 %s', case when new.is_secretary then '지정' else '해제' end); end if;
  if new.grade is distinct from old.grade and (new.grade in ('BM', 'SM') or old.grade in ('BM', 'SM')) then d := d || format(' 직급 %s → %s', old.grade, new.grade); end if;
  if d <> '' then perform app.sec_alert('role_change', new.id, format('%s 님:%s', new.name, d)); end if;
  return null;
end $$;
drop trigger if exists zz_role_alert on public.profiles;
create trigger zz_role_alert after update on public.profiles for each row execute function app.tg_role_alert();

-- ---------------------------------------------------------------- 4) 민감정보 열람 속도 제한
--  cred_get · appointee_pii_get · sec_request_pii_get · otp_get 은 값을 돌려주기 전에 audit_log 에 'read' 를 남김.
--  그 기록이 들어갈 때 세어서, 너무 많으면 오류 → 함수 전체가 취소돼 값이 안 나감
create index if not exists audit_log_actor_at on public.audit_log (actor_id, at desc);
create or replace function app.tg_read_throttle() returns trigger
language plpgsql security definer set search_path = public as $$
declare n10 int; n24 int;
begin
  if new.action <> 'read' or new.actor_id is null
     or new.tbl not in ('insurer_logins', 'appointee_pii', 'sec_request_pii', 'cred_otps') then return new; end if;
  perform pg_advisory_xact_lock(hashtext('read:' || new.actor_id::text));
  select count(*) filter (where at > now() - interval '10 minutes'), count(*) into n10, n24
    from public.audit_log
   where actor_id = new.actor_id and action = 'read' and at > now() - interval '24 hours'
     and tbl in ('insurer_logins', 'appointee_pii', 'sec_request_pii', 'cred_otps');
  if n10 >= 30 or n24 >= 150 then
    raise exception '민감정보를 짧은 시간에 너무 많이 열어서 잠시 막았어요. 운영자(서정원)에게 말해 주세요';
  end if;
  if n10 = 19 then perform app.sec_alert('bulk_read', new.actor_id, format('%s 님이 10분 안에 비밀번호·개인정보를 20번 열었어요', coalesce(new.actor_name, ''))); end if;
  if n24 = 99 then perform app.sec_alert('bulk_read', new.actor_id, format('%s 님이 하루에 비밀번호·개인정보를 100번 열었어요', coalesce(new.actor_name, ''))); end if;
  return new;
end $$;
drop trigger if exists read_throttle on public.audit_log;
create trigger read_throttle before insert on public.audit_log for each row execute function app.tg_read_throttle();

-- ---------------------------------------------------------------- 6) 요청 빈도 제한 (표가 있는 것만)
create or replace function app.tg_rate_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- 인자: 이름, 최대 횟수, 기간
  perform app.rate_hit(tg_argv[0] || ':' || coalesce(auth.uid()::text, ''), tg_argv[1]::int, tg_argv[2]::interval);
  return new;
end $$;
do $$
declare x text[];
begin
  foreach x slice 1 in array array[
    array['feedback',         'feedback',  '20', '1 hour'],
    array['sec_requests',     'secreq',    '40', '1 day'],
    array['cred_otps',        'otp',       '10', '10 minutes'],
    array['consent_requests', 'consent',   '30', '1 hour'],
    array['bojang_requests',  'bojang',    '30', '1 hour'],
    array['car_sends',        'car',       '60', '1 hour']]
  loop
    if to_regclass('public.' || x[1]) is not null then
      execute format('drop trigger if exists zz_rate on public.%I', x[1]);
      execute format('create trigger zz_rate before insert on public.%I for each row execute function app.tg_rate_insert(%L, %L, %L)', x[1], x[2], x[3], x[4]);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- 6-1) AI 문구 추천 하루 30번 (Edge Function 이 서비스 키로 부름)
create or replace function public.ai_quota_hit(p_member uuid, p_max int default 30) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform pg_advisory_xact_lock(hashtext('ai:' || p_member::text));
  select count(*) into n from app.rate_hits where bucket = 'ai:' || p_member::text and at > now() - interval '1 day';
  if n >= p_max then return false; end if;
  insert into app.rate_hits (bucket) values ('ai:' || p_member::text);
  return true;
end $$;
revoke execute on function public.ai_quota_hit(uuid, int) from public, anon, authenticated;
grant execute on function public.ai_quota_hit(uuid, int) to service_role;
