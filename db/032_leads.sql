-- 032: 가망고객 관리 (leads) — 등록 → 전화(TA) → 통화 → 약속 → 상담 → 계약, 접촉 기록  ※ 예전 빈 표 prospects 는 안 씀
create table if not exists public.leads (
  id          uuid primary key default gen_random_uuid(),
  member_id   uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name        text not null,
  phone       text,
  source      text not null default '직접',          -- 직접·소개·지인·실손·자동차·누수담보·기존고객 …
  grade       text check (grade in ('A', 'B', 'C')),
  stage       text not null default 'new' check (stage in ('new', 'called', 'talked', 'appt', 'consult', 'won', 'lost')),
  next_at     date,                                  -- 다음 연락일
  appt_at     timestamptz,                           -- 약속 일시
  birthday    date,
  memo        text,
  ref         text,                                  -- 연결 고리 (예: silson:<계약 id>, car:<계약 id>, old:<예전 id>)
  calls       int not null default 0,
  last_at     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists leads_member on public.leads (member_id, stage, next_at);
create unique index if not exists leads_ref on public.leads (member_id, ref) where ref is not null;

create table if not exists public.lead_logs (
  id           uuid primary key default gen_random_uuid(),
  lead_id  uuid not null references public.leads(id) on delete cascade,
  member_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind         text not null check (kind in ('call', 'noanswer', 'talk', 'appt', 'consult', 'won', 'lost', 'msg', 'memo')),
  note         text,
  at           timestamptz not null default now()
);
create index if not exists lead_logs_p on public.lead_logs (lead_id, at desc);
create index if not exists lead_logs_m on public.lead_logs (member_id, at desc);

alter table public.leads enable row level security;
alter table public.lead_logs enable row level security;
grant select, insert, update, delete on public.leads, public.lead_logs to authenticated;
drop policy if exists pr_read on public.leads;
create policy pr_read on public.leads for select to authenticated using (app.can_see(member_id));
drop policy if exists pr_write on public.leads;
create policy pr_write on public.leads for all to authenticated
  using (member_id = auth.uid()) with check (member_id = auth.uid() and app.is_member());
drop policy if exists pl_read on public.lead_logs;
create policy pl_read on public.lead_logs for select to authenticated using (app.can_see(member_id));
drop policy if exists pl_write on public.lead_logs;
create policy pl_write on public.lead_logs for all to authenticated
  using (member_id = auth.uid()) with check (member_id = auth.uid() and app.is_member()
    and exists (select 1 from public.leads p where p.id = lead_id and p.member_id = auth.uid()));

-- 기록이 쌓이면 단계·통화 수·마지막 연락을 자동으로 맞춤 (단계는 앞으로만, 계약·종료는 그대로 반영)
create or replace function app.tg_lead_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare ord constant text[] := array['new', 'called', 'talked', 'appt', 'consult', 'won'];
        nxt text;
begin
  nxt := case new.kind when 'call' then 'called' when 'noanswer' then 'called' when 'talk' then 'talked'
                       when 'appt' then 'appt' when 'consult' then 'consult' when 'won' then 'won' when 'lost' then 'lost' end;
  update public.leads p set
    calls = p.calls + case when new.kind = 'call' then 1 else 0 end,
    last_at = case when new.kind in ('memo') then p.last_at else greatest(coalesce(p.last_at, new.at), new.at) end,
    stage = case
      when nxt is null then p.stage
      when nxt in ('won', 'lost') then nxt
      when p.stage in ('won', 'lost') then p.stage
      when array_position(ord, nxt) > array_position(ord, p.stage) then nxt
      else p.stage end,
    updated_at = now()
  where p.id = new.lead_id;
  return new;
end $$;
drop trigger if exists lead_log_after on public.lead_logs;
create trigger lead_log_after after insert on public.lead_logs for each row execute function app.tg_lead_log();

-- 기간별 퍼널 (보는 사람 권한 그대로: 본인 · SM 자기 팀 · BM 전체)
create or replace function public.lead_funnel(p_from date, p_to date default current_date)
returns table (member_id uuid, name text, team_id uuid, calls int, talks int, appts int, consults int, wons int, prospects int)
language sql stable security invoker set search_path = public as $$
  select pr.id, pr.name, pr.team_id,
    count(*) filter (where l.kind = 'call')::int,
    count(*) filter (where l.kind = 'talk')::int,
    count(*) filter (where l.kind = 'appt')::int,
    count(*) filter (where l.kind = 'consult')::int,
    count(*) filter (where l.kind = 'won')::int,
    (select count(*) from public.leads p where p.member_id = pr.id and p.stage not in ('won', 'lost'))::int
  from public.profiles pr
  left join public.lead_logs l on l.member_id = pr.id and l.at >= p_from and l.at < p_to + 1
  where pr.active and pr.left_at is null and app.can_see(pr.id)
  group by pr.id, pr.name, pr.team_id
  order by 4 desc, 2;
$$;
grant execute on function public.lead_funnel(date, date) to authenticated;

-- 패치노트
insert into public.notices (kind, version, title, body, audience)
select 'patch', 'v5.4', '가망고객 관리 · 실손 5세대 전환',
'NEW 홈 › 고객: 가망고객 등록 → 📞 전화(오늘 TA 자동 +1) → 통화 결과·약속·다음 연락일까지 한 번에
NEW 홈 › 오늘: 오늘 연락할 가망고객과 오늘 약속이 맨 위에 떠요
NEW 계약관리 › 실손 5세대: 4세대 실손 재가입(→5세대) 다가오는 고객, 이미 바뀐 고객, 초기 실손 전환할인 대상을 모아 보여요. 안내 보내기·가망고객에 담기
NEW SM·지점장: 우리 팀 › 가망고객에서 팀원별 전화·통화·약속·상담·계약 흐름
UP 홈 상단 정리: ''예상 계약 포함''은 실적·급여에서만 보여요', 'all'
where not exists (select 1 from public.notices where kind = 'patch' and version = 'v5.4');
