-- 013: 환산율표 PDF(종형·납입기간 포함) + 상품 매칭은 총무 PC(파이썬)에서, 서버는 결과만 받음
--   · canp_rates: 종형/구분(variant) 칸 추가
--   · policies.canp_note: 어떤 상품·종형·납기·환산율로 계산했는지 (예: "M-케어 건강보험 무배당 · 갱신형 · 20년납이상 · 850% · 2026-07표")
--   · 에즈 데이터에는 납입기간이 없어서 납기는 추정(종신 10년납, 그 외 20년납 기준) → 총무가 앱에서 고를 수 있음
alter table public.canp_rates add column if not exists variant text not null default '';
alter table public.canp_rates drop constraint if exists canp_rates_rate_check;
alter table public.canp_rates add constraint canp_rates_rate_check check (rate >= 0 and rate < 10000);   -- 0% 상품도 있음 (수수료 없음)
alter table public.canp_rates drop constraint if exists canp_rates_name_period_effective_month_key;
drop index if exists canp_rates_uk;
create unique index canp_rates_uk on public.canp_rates (insurer, name, variant, period, effective_month);
create index if not exists canp_rates_month on public.canp_rates (effective_month);
alter table public.policies add column if not exists canp_note text;

-- 동기화 때 CANP 정하기: 직접 고친 값 → 에즈 값 → PC가 계산해 보낸 환산율 값 → 예전 환산율 값 유지 → 0
create or replace function app.resolve_canp(p_kind text, p_product text, p_premium int, p_date date, p_canp int, p_src text,
                                            o_canp int, o_src text, out canp int, out src text)
language plpgsql stable security definer set search_path = public as $$
begin
  if o_src = 'manual' then canp := o_canp; src := 'manual'; return; end if;
  if coalesce(p_canp, 0) > 0 then canp := p_canp; src := case when p_src = 'rate' then 'rate' else 'az' end; return; end if;
  if o_src = 'rate' and coalesce(o_canp, 0) > 0 then canp := o_canp; src := 'rate'; return; end if;
  canp := 0; src := 'none';
end $$;

create or replace function public.sync_policies(p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; n_ins int := 0; n_upd int := 0; unknown jsonb := '{}'::jsonb; rec uuid; own uuid; was boolean;
  old record; c record;
begin
  if not app.can_sync() then raise exception '동기화 권한이 없어요'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    rec := app.member_by_az_name(r->>'recruiter');
    own := coalesce(app.member_by_az_name(r->>'owner'), rec);
    if rec is null and coalesce(r->>'recruiter', '') <> '' then
      unknown := jsonb_set(unknown, array[r->>'recruiter'], to_jsonb(coalesce((unknown->>(r->>'recruiter'))::int, 0) + 1));
    end if;
    select p.canp, p.canp_source, p.canp_note into old from public.policies p where p.insurer = r->>'insurer' and p.policy_no = r->>'policy_no';
    was := found;
    select * into c from app.resolve_canp(r->>'kind', r->>'product', (r->>'premium')::int, (r->>'contract_date')::date,
                                          (r->>'canp')::int, r->>'canp_source', old.canp, old.canp_source);
    insert into public.policies as p (owner_id, recruiter_id, insurer, policy_no, kind, product, premium, canp, canp_source, canp_note,
                                      contract_date, receipt_date, status, status_date, paid_count, last_paid_month, unpaid_count,
                                      contractor_name, source, synced_at)
    values (own, rec, r->>'insurer', r->>'policy_no', r->>'kind', r->>'product', (r->>'premium')::int, c.canp, c.src,
            case when c.src = 'rate' then coalesce(nullif(r->>'canp_note', ''), old.canp_note) when c.src = 'manual' then old.canp_note end,
            (r->>'contract_date')::date, (r->>'receipt_date')::date, r->>'status', null, (r->>'paid_count')::int, r->>'last_paid_month',
            coalesce((r->>'unpaid_count')::int, 0), r->>'contractor', 'az', now())
    on conflict (insurer, policy_no) do update set
      owner_id = excluded.owner_id, recruiter_id = excluded.recruiter_id, kind = excluded.kind, product = excluded.product,
      premium = excluded.premium, canp = excluded.canp, canp_source = excluded.canp_source, canp_note = excluded.canp_note,
      contract_date = excluded.contract_date, receipt_date = excluded.receipt_date,
      status_date = case when p.status is distinct from excluded.status and excluded.status in ('실효', '해지', '해약', '소멸')
                         then current_date else p.status_date end,
      status = excluded.status, paid_count = excluded.paid_count, last_paid_month = excluded.last_paid_month,
      unpaid_count = excluded.unpaid_count, contractor_name = excluded.contractor_name, synced_at = now();
    if was then n_upd := n_upd + 1; else n_ins := n_ins + 1; end if;
  end loop;
  insert into public.branch_settings(key, value) values ('last_sync', to_jsonb(now()))
    on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'unknown_names', unknown);
end $$;
revoke execute on function public.sync_policies(jsonb) from anon, public;
grant  execute on function public.sync_policies(jsonb) to authenticated;

-- 환산율표 새로 올린 뒤 PC가 계산한 결과를 한꺼번에 반영: [{id, canp, note}] — 에즈 값·직접 고친 값은 건드리지 않음
create or replace function public.apply_canp_batch(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not app.can_sync() then raise exception '권한이 없어요'; end if;
  with x as (select (e->>'id')::uuid id, (e->>'canp')::int canp, e->>'note' note from jsonb_array_elements(p_rows) e),
  u as (
    update public.policies p set canp = x.canp, canp_source = 'rate', canp_note = x.note
    from x where p.id = x.id and coalesce(p.canp_source, 'none') in ('none', 'rate') and x.canp > 0
    returning 1)
  select count(*) into n from u;
  return n;
end $$;
revoke execute on function public.apply_canp_batch(jsonb) from anon, public;
grant  execute on function public.apply_canp_batch(jsonb) to authenticated;

-- 서버 쪽 단순 매칭은 더 이상 안 씀 (PC 매칭으로 대체)
drop function if exists public.apply_canp_rates();

-- set_policy_canp: 자동으로 되돌리면 PC가 다음 계산 때 다시 채우도록 none 으로 (메모는 남김)
create or replace function public.set_policy_canp(p_id uuid, p_canp int, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if not app.can_sync() then raise exception '총무·운영자만 고칠 수 있어요'; end if;
  select * into p from public.policies where id = p_id;
  if not found then raise exception '계약을 찾을 수 없어요'; end if;
  if p_canp is not null then
    if p_canp < 0 or p_canp > 100000000 then raise exception 'CANP 값을 확인해 주세요'; end if;
    update public.policies set canp = p_canp, canp_source = 'manual', canp_note = coalesce(p_note, canp_note), canp_by = auth.uid(), canp_at = now() where id = p_id;
    insert into public.audit_log(actor_id, actor_name, tbl, row_id, action)
      values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'policies', p_id, format('CANP 수정 %s: %s → %s %s', p.policy_no, p.canp, p_canp, coalesce(p_note, '')));
    return jsonb_build_object('canp', p_canp, 'src', 'manual');
  end if;
  update public.policies set canp = 0, canp_source = 'none', canp_by = auth.uid(), canp_at = now() where id = p_id;
  insert into public.audit_log(actor_id, actor_name, tbl, row_id, action)
    values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'policies', p_id, format('CANP 자동으로 되돌림 %s: %s', p.policy_no, p.canp));
  return jsonb_build_object('canp', 0, 'src', 'none');
end $$;
drop function if exists public.set_policy_canp(uuid, int);
revoke execute on function public.set_policy_canp(uuid, int, text) from anon, public;
grant  execute on function public.set_policy_canp(uuid, int, text) to authenticated;

-- 확인 목록에 계산 메모·종류(상품 묶음) 포함
drop function if exists public.canp_review(text, text, int);
create or replace function public.canp_review(p_filter text default 'check', p_q text default null, p_limit int default 300)
returns table (id uuid, insurer text, policy_no text, product text, premium int, canp int, canp_source text, canp_note text,
               contract_date date, status text, recruiter text, contractor text, canp_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.insurer, p.policy_no, p.product, p.premium, p.canp, coalesce(p.canp_source, 'none'), p.canp_note, p.contract_date, p.status,
         coalesce(m.name, ''), p.contractor_name, p.canp_at
  from public.policies p left join public.profiles m on m.id = p.recruiter_id
  where app.can_sync() and p.kind = 'life'
    and (case p_filter when 'none' then coalesce(p.canp_source, 'none') = 'none' and coalesce(p.premium, 0) > 0
                       when 'rate' then p.canp_source = 'rate'
                       when 'manual' then p.canp_source = 'manual'
                       when 'check' then coalesce(p.canp_source, 'none') in ('none', 'rate') and coalesce(p.premium, 0) > 0
                       else true end)
    and (p_q is null or p_q = '' or p.policy_no ilike '%' || p_q || '%' or p.product ilike '%' || p_q || '%'
         or p.contractor_name ilike '%' || p_q || '%' or m.name ilike '%' || p_q || '%')
  order by p.contract_date desc
  limit least(coalesce(p_limit, 300), 1000)
$$;
revoke execute on function public.canp_review(text, text, int) from anon, public;
grant  execute on function public.canp_review(text, text, int) to authenticated;
