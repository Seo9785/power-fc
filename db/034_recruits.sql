-- 034: 리쿠르팅 후보 관리 — 후보 → 면담 → 설명회 → 위촉 제안 → 위촉 (FC 소개 · SM/BM 관리)
create table if not exists public.recruits (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references public.profiles(id) on delete cascade,   -- 등록한 사람 (FC 소개면 그 FC)
  name          text not null,
  phone         text,
  source        text not null default '소개',      -- 소개·지인·개척·채용공고·SNS·기타
  stage         text not null default 'lead' check (stage in ('lead', 'meet', 'seminar', 'offer', 'appointed', 'dropped')),
  next_at       date,
  meet_at       timestamptz,
  job           text,                               -- 지금 하는 일
  memo          text,
  last_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists recruits_owner on public.recruits (owner_id, stage);

create table if not exists public.recruit_logs (
  id          uuid primary key default gen_random_uuid(),
  recruit_id  uuid not null references public.recruits(id) on delete cascade,
  member_id   uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  kind        text not null check (kind in ('call', 'meet', 'seminar', 'offer', 'appointed', 'dropped', 'memo')),
  note        text,
  at          timestamptz not null default now()
);
create index if not exists recruit_logs_r on public.recruit_logs (recruit_id, at desc);

alter table public.recruits enable row level security;
alter table public.recruit_logs enable row level security;
grant select, insert, update, delete on public.recruits, public.recruit_logs to authenticated;
-- 보기: 본인 등록분 + SM(자기 팀원 등록분) + BM(전체) / 쓰기: 본인 + 그 팀 SM·BM
drop policy if exists rc_read on public.recruits;
create policy rc_read on public.recruits for select to authenticated using (app.can_see(owner_id));
drop policy if exists rc_ins on public.recruits;
create policy rc_ins on public.recruits for insert to authenticated with check (owner_id = auth.uid() and app.is_member());
drop policy if exists rc_upd on public.recruits;
create policy rc_upd on public.recruits for update to authenticated using (app.can_see(owner_id)) with check (app.can_see(owner_id));
drop policy if exists rc_del on public.recruits;
create policy rc_del on public.recruits for delete to authenticated using (app.can_see(owner_id));
drop policy if exists rl_read on public.recruit_logs;
create policy rl_read on public.recruit_logs for select to authenticated
  using (exists (select 1 from public.recruits r where r.id = recruit_id and app.can_see(r.owner_id)));
drop policy if exists rl_ins on public.recruit_logs;
create policy rl_ins on public.recruit_logs for insert to authenticated
  with check (member_id = auth.uid() and app.is_member() and exists (select 1 from public.recruits r where r.id = recruit_id and app.can_see(r.owner_id)));

-- 기록 → 단계·마지막 연락 (단계는 앞으로만, 위촉·중단은 그대로)
create or replace function app.tg_recruit_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare ord constant text[] := array['lead', 'meet', 'seminar', 'offer', 'appointed'];
begin
  update public.recruits r set
    last_at = case when new.kind = 'memo' then r.last_at else new.at end,
    stage = case
      when new.kind in ('appointed', 'dropped') then new.kind
      when new.kind in ('meet', 'seminar', 'offer') and r.stage not in ('appointed', 'dropped')
           and array_position(ord, new.kind) > array_position(ord, r.stage) then new.kind
      else r.stage end,
    updated_at = now()
  where r.id = new.recruit_id;
  return new;
end $$;
drop trigger if exists recruit_log_after on public.recruit_logs;
create trigger recruit_log_after after insert on public.recruit_logs for each row execute function app.tg_recruit_log();

-- 사람별 리쿠르팅 현황 (보는 사람 권한 그대로)
create or replace function public.recruit_board()
returns table (owner_id uuid, name text, team_id uuid, total int, meet int, seminar int, offer int, appointed int, this_month int)
language sql stable security invoker set search_path = public as $$
  select pr.id, pr.name, pr.team_id,
    count(r.id) filter (where r.stage <> 'dropped')::int,
    count(r.id) filter (where r.stage in ('meet', 'seminar', 'offer', 'appointed'))::int,
    count(r.id) filter (where r.stage in ('seminar', 'offer', 'appointed'))::int,
    count(r.id) filter (where r.stage in ('offer', 'appointed'))::int,
    count(r.id) filter (where r.stage = 'appointed')::int,
    count(r.id) filter (where r.created_at >= date_trunc('month', now()))::int
  from public.profiles pr join public.recruits r on r.owner_id = pr.id
  where app.can_see(pr.id)
  group by pr.id, pr.name, pr.team_id
  order by 4 desc;
$$;
grant execute on function public.recruit_board() to authenticated;

-- 패치노트
insert into public.notices (kind, version, title, body, audience)
select 'patch', 'v5.6', '리쿠르팅 도구 · 신입 90일 트랙',
'NEW 체험 모드: 가짜 데이터로 앱 전체를 써 볼 수 있어요 (면담 때 지원자 폰으로 바로)
NEW 예상 소득 시뮬레이터: 월 계약 건수·보험료로 1년 소득 미리 보기
NEW 소개 페이지 + QR: 도구 › 리쿠르팅 도구
NEW 리쿠르팅 후보 관리: 우리 팀 › 리쿠르팅 (면담 → 설명회 → 위촉), FC는 내 정보 › 함께할 사람 소개하기
NEW 신입 90일 트랙: 위촉 후 90일 동안 홈 › 오늘에서 할 일과 진도 확인, SM은 우리 팀 › 신입 트랙
NEW 가망고객: 갤럭시에서 주소록에서 골라 가져오기 (이미 있는 번호는 건너뜀)', 'all'
where not exists (select 1 from public.notices where kind = 'patch' and version = 'v5.6');
