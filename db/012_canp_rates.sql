-- 012: 상품 환산율표(매달 업로드) + CANP 자동계산 + 총무·운영자 CANP 직접 수정
-- 규칙 (급여계산기와 같음)
--   · 에즈 CANP가 0인 생보 계약은 환산율표로 계산: CANP = 월납 × 환산율 ÷ 100
--   · 상품명은 공백 빼고 같거나 서로 포함되면 맞는 걸로 봄. 같은 상품이 여러 적용월이면 계약월 이하 중 가장 최근 것
--   · canp_source: az(에즈 값) / rate(환산율표 계산) / manual(총무·운영자가 직접 고침) / none(환산율표에 없음)
--   · 직접 고친 값(manual)은 동기화가 다시 돌아도 덮어쓰지 않음

create table if not exists public.canp_rates (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  period          text not null default '',
  rate            numeric not null check (rate > 0 and rate < 10000),
  insurer         text not null default '',
  effective_month text not null check (effective_month ~ '^\d{4}-\d{2}$'),
  created_by      uuid references public.profiles(id) default auth.uid(),
  created_at      timestamptz not null default now(),
  unique (name, period, effective_month)
);
create index if not exists canp_rates_key on public.canp_rates (regexp_replace(name, '\s', '', 'g'));
alter table public.canp_rates enable row level security;
drop policy if exists canp_rates_read on public.canp_rates;
create policy canp_rates_read on public.canp_rates for select to authenticated using (app.is_member() or app.can_sync());
drop policy if exists canp_rates_write on public.canp_rates;
create policy canp_rates_write on public.canp_rates for all to authenticated using (app.can_sync()) with check (app.can_sync());
grant select, insert, update, delete on public.canp_rates to authenticated;

alter table public.policies drop constraint if exists policies_canp_source_check;
alter table public.policies add constraint policies_canp_source_check check (canp_source in ('az', 'rate', 'none', 'manual'));
alter table public.policies add column if not exists canp_by uuid references public.profiles(id);
alter table public.policies add column if not exists canp_at timestamptz;

-- 상품명·계약월 → 환산율 (없으면 null)
create or replace function app.rate_for(p_product text, p_month text) returns numeric
language sql stable security definer set search_path = public as $$
  with k as (select regexp_replace(coalesce(p_product, ''), '\s', '', 'g') as k),
  c as (
    select r.rate, r.effective_month, (regexp_replace(r.name, '\s', '', 'g') = k.k) as exact
    from public.canp_rates r, k
    where k.k <> '' and (regexp_replace(r.name, '\s', '', 'g') = k.k
       or strpos(k.k, regexp_replace(r.name, '\s', '', 'g')) > 0 or strpos(regexp_replace(r.name, '\s', '', 'g'), k.k) > 0)
  )
  select rate from c
  order by exact desc,
           (effective_month <= p_month) desc,
           case when effective_month <= p_month then effective_month end desc nulls last,
           effective_month asc
  limit 1
$$;

-- 동기화 때 CANP 정하기: 직접 고친 값 유지 → 에즈 값 → 환산율표 → 0
create or replace function app.resolve_canp(p_kind text, p_product text, p_premium int, p_date date, p_canp int, p_src text,
                                            o_canp int, o_src text, out canp int, out src text)
language plpgsql stable security definer set search_path = public as $$
declare rt numeric;
begin
  if o_src = 'manual' then canp := o_canp; src := 'manual'; return; end if;
  if coalesce(p_canp, 0) > 0 and coalesce(p_src, 'az') = 'az' then canp := p_canp; src := 'az'; return; end if;
  if p_kind = 'life' and coalesce(p_premium, 0) > 0 then
    rt := app.rate_for(p_product, to_char(p_date, 'YYYY-MM'));
    if rt is not null then canp := round(p_premium * rt / 100); src := 'rate'; return; end if;
  end if;
  if o_src = 'rate' and coalesce(o_canp, 0) > 0 and coalesce(p_canp, 0) = 0 then canp := o_canp; src := 'rate'; return; end if;  -- 표에서 빠졌으면 예전 계산값 유지
  canp := coalesce(nullif(p_canp, 0), 0); src := case when canp > 0 then coalesce(p_src, 'az') else 'none' end;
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
    select p.canp, p.canp_source into old from public.policies p where p.insurer = r->>'insurer' and p.policy_no = r->>'policy_no';
    was := found;
    select * into c from app.resolve_canp(r->>'kind', r->>'product', (r->>'premium')::int, (r->>'contract_date')::date,
                                          (r->>'canp')::int, r->>'canp_source', old.canp, old.canp_source);
    insert into public.policies as p (owner_id, recruiter_id, insurer, policy_no, kind, product, premium, canp, canp_source,
                                      contract_date, receipt_date, status, status_date, paid_count, last_paid_month, unpaid_count,
                                      contractor_name, source, synced_at)
    values (own, rec, r->>'insurer', r->>'policy_no', r->>'kind', r->>'product', (r->>'premium')::int, c.canp, c.src,
            (r->>'contract_date')::date, (r->>'receipt_date')::date, r->>'status', null, (r->>'paid_count')::int, r->>'last_paid_month',
            coalesce((r->>'unpaid_count')::int, 0), r->>'contractor', 'az', now())
    on conflict (insurer, policy_no) do update set
      owner_id = excluded.owner_id, recruiter_id = excluded.recruiter_id, kind = excluded.kind, product = excluded.product,
      premium = excluded.premium, canp = excluded.canp, canp_source = excluded.canp_source,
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

-- 환산율표를 새로 올린 뒤: 에즈 CANP가 없던 생보 계약(rate/none)을 다시 계산. 직접 고친 값·에즈 값은 그대로, 표에 없는 상품도 그대로
-- 반환: rate = 이번에 계산한 건수, none = 아직 환산율표에 없어 CANP 0인 건수
create or replace function public.apply_canp_rates() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n_rate int := 0; n_none int := 0;
begin
  if not app.can_sync() then raise exception '권한이 없어요'; end if;
  with x as (
    select p.id, app.rate_for(p.product, to_char(p.contract_date, 'YYYY-MM')) as rt, p.premium
    from public.policies p
    where p.kind = 'life' and coalesce(p.canp_source, 'none') in ('rate', 'none') and coalesce(p.premium, 0) > 0
  ), u as (
    update public.policies p set canp = round(x.premium * x.rt / 100), canp_source = 'rate'
    from x where p.id = x.id and x.rt is not null   -- 표에 없는 상품은 건드리지 않음
    returning p.canp_source
  )
  select count(*) into n_rate from u;
  select count(*) into n_none from public.policies where kind = 'life' and coalesce(canp_source, 'none') = 'none' and coalesce(premium, 0) > 0;
  return jsonb_build_object('rate', n_rate, 'none', n_none);
end $$;
revoke execute on function public.apply_canp_rates() from anon, public;
grant  execute on function public.apply_canp_rates() to authenticated;

-- 총무·운영자: 계약 CANP 직접 고치기 (p_canp = null 이면 자동계산으로 되돌림)
create or replace function public.set_policy_canp(p_id uuid, p_canp int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p record; c record;
begin
  if not app.can_sync() then raise exception '총무·운영자만 고칠 수 있어요'; end if;
  select * into p from public.policies where id = p_id;
  if not found then raise exception '계약을 찾을 수 없어요'; end if;
  if p_canp is not null then
    if p_canp < 0 or p_canp > 100000000 then raise exception 'CANP 값을 확인해 주세요'; end if;
    update public.policies set canp = p_canp, canp_source = 'manual', canp_by = auth.uid(), canp_at = now() where id = p_id;
    insert into public.audit_log(actor_id, actor_name, tbl, row_id, action)
      values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'policies', p_id, format('CANP 수정 %s: %s → %s', p.policy_no, p.canp, p_canp));
    return jsonb_build_object('canp', p_canp, 'src', 'manual');
  end if;
  select * into c from app.resolve_canp(p.kind, p.product, p.premium, p.contract_date, 0, 'none', null, null);
  update public.policies set canp = c.canp, canp_source = c.src, canp_by = auth.uid(), canp_at = now() where id = p_id;
  insert into public.audit_log(actor_id, actor_name, tbl, row_id, action)
    values (auth.uid(), (select name from public.profiles where id = auth.uid()), 'policies', p_id, format('CANP 자동으로 %s: %s → %s', p.policy_no, p.canp, c.canp));
  return jsonb_build_object('canp', c.canp, 'src', c.src);
end $$;
revoke execute on function public.set_policy_canp(uuid, int) from anon, public;
grant  execute on function public.set_policy_canp(uuid, int) to authenticated;

-- 총무 확인용 목록: 생보 계약 + 모집인 이름 (총무는 팀원 명단을 못 보므로 여기서 붙여 줌)
create or replace function public.canp_review(p_filter text default 'check', p_q text default null, p_limit int default 300)
returns table (id uuid, insurer text, policy_no text, product text, premium int, canp int, canp_source text,
               contract_date date, status text, recruiter text, contractor text, canp_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.insurer, p.policy_no, p.product, p.premium, p.canp, coalesce(p.canp_source, 'none'), p.contract_date, p.status,
         coalesce(m.name, ''), p.contractor_name, p.canp_at
  from public.policies p left join public.profiles m on m.id = p.recruiter_id
  where app.can_sync() and p.kind = 'life'
    and (case p_filter when 'none' then coalesce(p.canp_source, 'none') = 'none' and coalesce(p.premium, 0) > 0
                       when 'rate' then p.canp_source = 'rate'
                       when 'manual' then p.canp_source = 'manual'
                       when 'check' then coalesce(p.canp_source, 'none') in ('none', 'rate')
                       else true end)
    and (p_q is null or p_q = '' or p.policy_no ilike '%' || p_q || '%' or p.product ilike '%' || p_q || '%'
         or p.contractor_name ilike '%' || p_q || '%' or m.name ilike '%' || p_q || '%')
  order by p.contract_date desc
  limit least(coalesce(p_limit, 300), 1000)
$$;
revoke execute on function public.canp_review(text, text, int) from anon, public;
grant  execute on function public.canp_review(text, text, int) to authenticated;
