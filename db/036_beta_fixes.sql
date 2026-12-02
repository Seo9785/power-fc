-- 036: 베타 점검 반영
--  1) 월초 미납 과다 표시 — 보험사 납입 반영이 늦는 1~9일에는 '지난달 1회 미납'을 아직 세지 않음
--  2) 가입 신청이 들어오면 팀 SM에게도 폰 알림 (rank-notify 함수만 바꿈)
--  3) 앱 안 '의견 보내기' — 어느 화면에서 보냈는지 같이 저장, 운영자에게 알림

-- ---------------------------------------------------------------- 1) 미납 회차
-- 미납 = 지난달까지 못 낸 달 수 (이번 달은 이체일 전일 수 있어 제외) — 동기화 스크립트와 같은 규칙
-- 3달 넘게 안 냈는데 '정상'이면 납입완료·일시납·납입면제로 보고 0 (진짜 미납이면 실효가 됨)
-- 추가: 1~9일(한국)에는 보험사 납입 반영이 늦어서 '지난달 1회'만 빠진 건 아직 미납으로 세지 않음
--       (2회 이상 = 실효 예정은 그대로 둠 — 그 전달은 확실히 안 냈으므로 먼저 연락하는 게 안전)
create or replace function app.calc_unpaid(p_status text, p_kind text, p_last text, p_at timestamptz default now())
returns int language sql stable as $$
  with k as (select (p_at at time zone 'Asia/Seoul')::date d),
  m as (select d, case when p_last ~ '^\d{4}-\d{2}$'
                    then ((extract(year from d) - substr(p_last, 1, 4)::int) * 12 + (extract(month from d) - substr(p_last, 6, 2)::int))::int - 1
               end u from k)
  select case when p_status = '정상' and p_kind in ('life', 'damage') and u between 1 and 2
              then case when u = 1 and extract(day from d) < 10 then 0 else u end
              else 0 end from m
$$;

create or replace function app.tg_policy_unpaid() returns trigger
language plpgsql as $$
begin
  -- 동기화(synced_at 바뀜)·납입월·상태가 바뀔 때만 다시 계산 → 10일 재계산(now 기준)을 되돌리지 않음
  if new.source = 'az' and (tg_op = 'INSERT' or new.synced_at is distinct from old.synced_at
                            or new.last_paid_month is distinct from old.last_paid_month or new.status is distinct from old.status) then
    new.unpaid_count := app.calc_unpaid(new.status, new.kind, new.last_paid_month, coalesce(new.synced_at, now()));
  end if;
  return new;
end $$;
drop trigger if exists policy_unpaid on public.policies;
create trigger policy_unpaid before insert or update on public.policies
  for each row execute function app.tg_policy_unpaid();

-- 지금 들어 있는 값도 새 규칙으로 다시 계산 (동기화 시각 기준)
update public.policies set unpaid_count = app.calc_unpaid(status, kind, last_paid_month, coalesce(synced_at, now()))
 where source = 'az' and unpaid_count is distinct from app.calc_unpaid(status, kind, last_paid_month, coalesce(synced_at, now()));

-- 매달 10일 새벽: 동기화가 없어도 1회 미납을 다시 세도록 한 번 다시 계산 (10일 00:05 KST = 9일 15:05 UTC)
create or replace function app.recalc_unpaid() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.policies set unpaid_count = app.calc_unpaid(status, kind, last_paid_month, now())
   where source = 'az' and status = '정상' and unpaid_count is distinct from app.calc_unpaid(status, kind, last_paid_month, now());
  get diagnostics n = row_count; return n;
end $$;
revoke execute on function app.recalc_unpaid() from public, anon, authenticated;
select cron.unschedule(jobname) from cron.job where jobname = 'pf_unpaid_recalc';
select cron.schedule('pf_unpaid_recalc', '5 15 9 * *', $$select app.recalc_unpaid()$$);
-- ---------------------------------------------------------------- 공통: 이벤트 알림 (Edge Function 호출)
create or replace function app.call_event(p_event text, p_id uuid) returns bigint
language sql security definer set search_path = public as $$
  select net.http_post(
    url := 'https://kiyirpyqcophryhzdsfy.supabase.co/functions/v1/daily-notify',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select v from public.push_config where k = 'cron_secret')),
    body := jsonb_build_object('kind', 'event', 'event', p_event, 'id', p_id),
    timeout_milliseconds := 30000)
$$;
revoke execute on function app.call_event(text, uuid) from public, anon, authenticated;

-- 2) 가입 신청 알림: 기존 024 트리거(rank-notify kind='signup')가 그대로 — 함수 쪽에서 받는 사람에 팀 SM 추가

-- ---------------------------------------------------------------- 3) 의견 보내기
create table if not exists public.feedback (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  body       text not null check (length(trim(body)) between 1 and 2000),
  screen     text,                                   -- 보낸 화면 (예: 홈 › 고객)
  app_ver    text,
  ua         text,
  status     text not null default 'new' check (status in ('new', 'done')),
  reply      text,
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists feedback_created on public.feedback (created_at desc);
alter table public.feedback enable row level security;
grant select, insert, update on public.feedback to authenticated;
drop policy if exists feedback_read on public.feedback;
create policy feedback_read on public.feedback for select using (member_id = auth.uid() or app.is_owner());
drop policy if exists feedback_ins on public.feedback;
create policy feedback_ins on public.feedback for insert with check (member_id = auth.uid() and app.is_member());
drop policy if exists feedback_upd on public.feedback;
create policy feedback_upd on public.feedback for update using (app.is_owner()) with check (app.is_owner());

create or replace function app.tg_feedback_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin perform app.call_event('feedback', new.id); exception when others then null; end;
  return new;
end $$;
drop trigger if exists feedback_notify on public.feedback;
create trigger feedback_notify after insert on public.feedback
  for each row execute function app.tg_feedback_notify();

-- ---------------------------------------------------------------- 공지
insert into public.notices (kind, version, title, body, audience)
select 'patch', 'v5.7', '가입 알림 · 의견 보내기',
'NEW 팀원이 가입 신청하면 SM에게 바로 알림이 가요 (우리 팀 › 팀원 › 승인 대기)
NEW 내 정보 › 의견 보내기 — 불편한 점을 앱에서 바로 보내 주세요
FIX 월초(1~9일)에 보험사 납입 반영 전이라 미납이 많이 보이던 문제', 'all'
where not exists (select 1 from public.notices where kind = 'patch' and version = 'v5.7');
