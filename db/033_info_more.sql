-- 033: 아침 알림에 더할 사실 — 이번 달 실손 5세대 전환 안내 대상, 오늘 연락할 가망고객, 요일(토 청구 · 월 정보전달)
create or replace function app.coach_facts_more(p_member uuid, p_day date) returns jsonb
language sql stable security definer set search_path = public as $$
  with sil as (
    select p.id from public.policies p
    where coalesce(p.recruiter_id, p.owner_id) = p_member and p.product ~ '실손|실비' and p.status in ('정상', '부활')
      and p.contract_date between '2021-07-01' and '2026-05-05'
      and date_trunc('month', p.contract_date + interval '5 years') = date_trunc('month', p_day::timestamp)
  )
  select jsonb_build_object(
    'dow', extract(isodow from p_day)::int,
    'silson_month', (select count(*) from sil),
    'silson_left', (select count(*) from sil where not exists (
        select 1 from public.leads l where l.member_id = p_member and l.ref = 'silson:' || sil.id and l.last_at is not null)),
    'lead_due', (select count(*) from public.leads l where l.member_id = p_member and l.stage not in ('won', 'lost')
        and ((l.next_at is not null and l.next_at <= p_day) or (l.next_at is null and l.last_at is null)
             or (l.appt_at is not null and (l.appt_at at time zone 'Asia/Seoul')::date = p_day))),
    'appt_today', (select count(*) from public.leads l where l.member_id = p_member and l.stage not in ('won', 'lost')
        and l.appt_at is not null and (l.appt_at at time zone 'Asia/Seoul')::date = p_day))
$$;
revoke execute on function app.coach_facts_more(uuid, date) from public, anon, authenticated;

create or replace function public.coach_facts_all(p_today date) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(app.coach_facts(p.id, p_today) || app.coach_facts_hc(p.id) || app.coach_facts_more(p.id, p_today) order by p.name), '[]'::jsonb)
  from public.profiles p where p.active and p.grade in ('FC', 'ASM', 'SM')
$$;
revoke execute on function public.coach_facts_all(date) from public, anon, authenticated;
grant execute on function public.coach_facts_all(date) to service_role;

create or replace function public.team_coach(p_day date, p_team uuid default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(app.coach_facts(p.id, p_day) || app.coach_facts_hc(p.id) || app.coach_facts_more(p.id, p_day) order by (p.grade = 'SM') desc, p.name), '[]'::jsonb)
  from public.profiles p
  where p.active and p.grade in ('FC', 'ASM', 'SM') and app.can_see(p.id)
    and (p_team is null or p.team_id = p_team)
    and (app.is_bm() or p.team_id = (select team_id from public.profiles where id = auth.uid()))
$$;
revoke execute on function public.team_coach(date, uuid) from public, anon;
grant execute on function public.team_coach(date, uuid) to authenticated;

-- 패치노트
insert into public.notices (kind, version, title, body, audience)
select 'patch', 'v5.5', '주간 정보전달 · 이달 실손 전환',
'NEW 토요일: 홈 › 오늘에 ''청구 정보전달'' 카드 — 내 문구(서명·계절 인사 자동)로 바로 보내기
NEW 월요일: 간병인·치매재가·종신이 없는 고객, 10년 넘은 계약 고객, 이번 주 보험 이슈를 앱이 미리 골라 두고 안내 문구까지 준비
NEW 홈 › 오늘: 이번 달 실손 5세대 전환 고객이 할 일로 떠요
UP 아침 7시 알림에 이번 달 실손 전환 · 오늘 연락할 가망고객 · 토/월 정보전달 안내가 함께 와요
※ 도구 › 주간 정보전달에서 요일과 상관없이 언제든 열 수 있어요', 'all'
where not exists (select 1 from public.notices where kind = 'patch' and version = 'v5.5');
