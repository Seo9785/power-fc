-- 028: 하루 루틴 + 아침 브리핑 + SM 리딩
--   · daily_plans  : FC 하루 기록 (TA 한 통수, 오늘 할 일 체크, 마무리 시각). 내일 할 일 = 다음 날 줄의 tasks
--   · daily_notes  : 알림으로 보낸(보낼) 내용 기록 — FC 아침 영업방향, SM 22시 리딩 요약. SM 리딩 탭이 이걸 읽음
--   · daily_briefs : 매일 아침 보험 이슈 브리핑 (뉴스 모음 + 있으면 AI 요약)
--   · TA 하루 목표는 member_settings key 'daily_goal' = {"ta": 20, "by": <정한 사람 id>} (FC가 정하고 SM이 고칠 수 있음)
--   알림 시간(한국): SM 전날 22:00 / FC 07:00 · 13:00 · 18:00 · (마무리 안 했으면) 20:00 — 주말 포함

create table if not exists public.daily_plans (
  member_id  uuid not null references public.profiles(id) on delete cascade,
  day        date not null,
  ta_goal    int,                                   -- 그날 목표 (비우면 daily_goal 값)
  ta_done    int not null default 0 check (ta_done >= 0),
  tasks      jsonb not null default '[]'::jsonb,    -- [{"t":"할 일","d":false}]
  closed_at  timestamptz,                           -- 하루 마무리 누른 시각
  updated_at timestamptz not null default now(),
  primary key (member_id, day)
);
alter table public.daily_plans enable row level security;
grant select, insert, update, delete on public.daily_plans to authenticated;
drop policy if exists daily_plans_all on public.daily_plans;
create policy daily_plans_all on public.daily_plans for all to authenticated
  using (app.can_see(member_id)) with check (app.can_see(member_id));

create table if not exists public.daily_notes (
  member_id  uuid not null references public.profiles(id) on delete cascade,
  day        date not null,                         -- 알림이 해당하는 날 (SM 22시 요약은 '내일' 날짜)
  kind       text not null check (kind in ('fc_morning', 'sm_lead')),
  title      text not null,
  body       text not null,
  data       jsonb not null default '{}'::jsonb,    -- 계산에 쓴 숫자·리딩 포인트
  sent_at    timestamptz,
  created_at timestamptz not null default now(),
  primary key (member_id, day, kind)
);
alter table public.daily_notes enable row level security;
grant select on public.daily_notes to authenticated;
drop policy if exists daily_notes_read on public.daily_notes;
create policy daily_notes_read on public.daily_notes for select to authenticated using (app.can_see(member_id));

create table if not exists public.daily_briefs (
  day        date primary key,
  items      jsonb not null default '[]'::jsonb,    -- [{"topic","title","link","source","pub"}]
  summary    jsonb,                                 -- AI 요약 {"issues":[{"title","point","talk"}]} (키가 있을 때만)
  created_at timestamptz not null default now()
);
alter table public.daily_briefs enable row level security;
grant select on public.daily_briefs to authenticated;
drop policy if exists daily_briefs_read on public.daily_briefs;
create policy daily_briefs_read on public.daily_briefs for select to authenticated using (app.is_member());

-- 한 사람의 '오늘 상황' 숫자 (서버 알림·앱 리딩 탭 공용). 권한 확인은 부르는 쪽에서
create or replace function app.coach_facts(p_member uuid, p_today date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  pr record; ym text := to_char(p_today, 'YYYY-MM');
  m_from date := date_trunc('month', p_today)::date; m_to date := (date_trunc('month', p_today) + interval '1 month - 1 day')::date;
  c_from date := make_date(extract(year from p_today)::int, ((extract(month from p_today)::int - 1) / 2) * 2 + 1, 1);
  c_to date; wk date := app.week_start_3w(p_today);
  goal int; tgt bigint; m_cnt int; m_canp bigint; c_canp bigint; tw int; streak int := 0; w date; n int;
  unp1 int; unp2 int; td record; yd record;
begin
  select p.id, p.name, p.grade, p.team_id, t.name team into pr from public.profiles p left join public.teams t on t.id = p.team_id where p.id = p_member;
  if not found then return null; end if;
  c_to := (c_from + interval '2 month - 1 day')::date;
  select coalesce(nullif((value->>'ta'), '')::int, 20) into goal from public.member_settings where member_id = p_member and key = 'daily_goal';
  goal := coalesce(goal, 20);
  select coalesce(nullif((s1.value->('me_' || ym)->>'targetCanp'), '')::bigint, nullif((s2.value->'monthlyParams'->('me_' || ym)->>'targetCanp'), '')::bigint, 0)
    into tgt
    from (select 1) d
    left join public.member_settings s1 on s1.member_id = p_member and s1.key = 'salary_targets'
    left join public.member_settings s2 on s2.member_id = p_member and s2.key = 'salary';
  select count(*)::int, coalesce(sum(canp), 0) into m_cnt, m_canp from public.policies
    where recruiter_id = p_member and kind = 'life' and status in ('정상', '미결') and receipt_date between m_from and m_to;
  select coalesce(sum(canp), 0) into c_canp from public.policies
    where recruiter_id = p_member and kind = 'life' and status in ('정상', '미결') and receipt_date between c_from and c_to;
  -- 3W (계약일 월~일 · 1만원 이상 · 정상+미결)
  select count(*)::int into tw from public.policies x where x.recruiter_id = p_member and x.premium >= 10000 and x.status in ('정상', '미결')
    and coalesce(x.contract_date, x.receipt_date) between wk and wk + 6;
  w := wk - 7;
  loop
    select count(*)::int into n from public.policies x where x.recruiter_id = p_member and x.premium >= 10000 and x.status in ('정상', '미결')
      and coalesce(x.contract_date, x.receipt_date) between w and w + 6;
    exit when n < 3 or streak > 104;
    streak := streak + 1; w := w - 7;
  end loop;
  select count(*) filter (where unpaid_count >= 1)::int, count(*) filter (where unpaid_count >= 2)::int into unp1, unp2
    from public.policies where (owner_id = p_member or recruiter_id = p_member) and status = '정상' and unpaid_count >= 1;
  select ta_goal, ta_done, tasks, closed_at into td from public.daily_plans where member_id = p_member and day = p_today;
  select ta_goal, ta_done, tasks, closed_at into yd from public.daily_plans where member_id = p_member and day = p_today - 1;
  return jsonb_build_object(
    'id', pr.id, 'name', pr.name, 'grade', pr.grade, 'team_id', pr.team_id, 'team', pr.team, 'day', p_today,
    'ta_goal', coalesce(td.ta_goal, goal), 'ta_done', coalesce(td.ta_done, 0), 'tasks', coalesce(td.tasks, '[]'::jsonb), 'closed', td.closed_at is not null,
    'y_ta_goal', coalesce(yd.ta_goal, goal), 'y_ta_done', coalesce(yd.ta_done, 0), 'y_closed', yd.closed_at is not null, 'y_logged', coalesce(yd.ta_done, 0) > 0 or yd.closed_at is not null,
    'y_tasks_total', coalesce(jsonb_array_length(yd.tasks), 0), 'y_tasks_done', coalesce((select count(*) from jsonb_array_elements(yd.tasks) e where (e->>'d')::boolean), 0),
    'month_target', tgt, 'month_cnt', m_cnt, 'month_canp', m_canp, 'month_days_left', (m_to - p_today) + 1, 'month_days', (m_to - m_from) + 1,
    'conv_canp', c_canp, 'conv_to', c_to, 'conv_days_left', (c_to - p_today) + 1,
    'w3_this', tw, 'w3_streak', streak, 'w3_days_left', (wk + 6 - p_today) + 1,
    'unpaid', coalesce(unp1, 0), 'lapse_soon', coalesce(unp2, 0));
end $$;
revoke execute on function app.coach_facts(uuid, date) from public, anon, authenticated;
grant execute on function app.coach_facts(uuid, date) to service_role;

-- 서버(알림)용: 알림 받을 사람 전원의 숫자 — FC·ASM·SM (지점장·총무 제외)
create or replace function public.coach_facts_all(p_today date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(app.coach_facts(p.id, p_today) order by p.name), '[]'::jsonb)
  from public.profiles p where p.active and p.grade in ('FC', 'ASM', 'SM')
$$;
revoke execute on function public.coach_facts_all(date) from public, anon, authenticated;
grant execute on function public.coach_facts_all(date) to service_role;

-- 앱(SM 리딩 탭)용: 내가 볼 수 있는 사람들의 숫자 — SM은 우리 팀, 지점장·운영자는 전체(팀 지정 가능)
create or replace function public.team_coach(p_day date, p_team uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(app.coach_facts(p.id, p_day) order by (p.grade = 'SM') desc, p.name), '[]'::jsonb)
  from public.profiles p
  where p.active and p.grade in ('FC', 'ASM', 'SM') and app.can_see(p.id)
    and (p_team is null or p.team_id = p_team)
    and (app.is_bm() or p.team_id = (select team_id from public.profiles where id = auth.uid()))
$$;
revoke execute on function public.team_coach(date, uuid) from public, anon;
grant execute on function public.team_coach(date, uuid) to authenticated;

-- 알림 서버 권한
grant select, insert, update on public.daily_notes, public.daily_briefs to service_role;
grant select on public.daily_plans, public.member_settings, public.policies to service_role;

-- 예약 (UTC 기준 · 한국 = UTC+9) — 주말 포함 매일
create or replace function app.call_daily_notify(p_kind text) returns bigint
language sql security definer set search_path = public as $$
  select net.http_post(
    url := 'https://kiyirpyqcophryhzdsfy.supabase.co/functions/v1/daily-notify',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select v from public.push_config where k = 'cron_secret')),
    body := jsonb_build_object('kind', p_kind),
    timeout_milliseconds := 120000)
$$;
revoke execute on function app.call_daily_notify(text) from public, anon, authenticated;

select cron.unschedule(jobname) from cron.job where jobname like 'pf_daily_%';
select cron.schedule('pf_daily_brief',   '40 21 * * *', $$select app.call_daily_notify('brief')$$);       -- 06:40 브리핑 만들기
select cron.schedule('pf_daily_morning', '0 22 * * *',  $$select app.call_daily_notify('fc_morning')$$);  -- 07:00 FC 아침
select cron.schedule('pf_daily_midday',  '0 4 * * *',   $$select app.call_daily_notify('fc_midday')$$);   -- 13:00 중간 점검
select cron.schedule('pf_daily_evening', '0 9 * * *',   $$select app.call_daily_notify('fc_evening')$$);  -- 18:00 마무리
select cron.schedule('pf_daily_remind',  '0 11 * * *',  $$select app.call_daily_notify('fc_remind')$$);   -- 20:00 마무리 안 한 사람
select cron.schedule('pf_daily_sm',      '0 13 * * *',  $$select app.call_daily_notify('sm_lead')$$);     -- 22:00 SM 내일 리딩
