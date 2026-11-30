-- 014: 보험사 시책(익월·13회차·연속가동 등) — 총무·운영자·지점장이 등록, 모두 보기
-- config 예)
--   익월·13회차: { "kinds":["damage"], "rate":380, "tiers":[{"min":100000,"pay":380000},...],
--                  "incl":["펫"], "excl":["실손","펫","라이프업","단체"], "excl_self":true, "pay_month":"2026-12" }
--     · tiers 가 있으면 구간표(구간 사이 금액은 아래 구간), 없으면 rate% × 실적 (월누계)
--   연속가동: { "parts":[{"from":"2026-10-19","to":"2026-10-31"},...], "stiers":[{"req":[100000,200000,200000],"pay":1000000},...], "pay_month":"2028-02" }
create table if not exists public.incentives (
  id          uuid primary key default gen_random_uuid(),
  insurer     text not null default '',            -- 비우면 전 보험사
  name        text not null,
  kind        text not null check (kind in ('next', 'w13', 'streak')),   -- 익월 / 13회차 / 연속가동
  period_from date not null,
  period_to   date not null,
  config      jsonb not null default '{}',
  active      boolean not null default true,
  created_by  uuid references public.profiles(id) default auth.uid(),
  created_at  timestamptz not null default now(),
  check (period_to >= period_from)
);
create index if not exists incentives_period on public.incentives (period_from, period_to);
alter table public.incentives enable row level security;
grant select, insert, update, delete on public.incentives to authenticated;
drop policy if exists inc_read on public.incentives;
create policy inc_read on public.incentives for select to authenticated using (app.is_member() or app.can_sync());
drop policy if exists inc_write on public.incentives;
create policy inc_write on public.incentives for all to authenticated using (app.is_bm() or app.can_sync()) with check (app.is_bm() or app.can_sync());
